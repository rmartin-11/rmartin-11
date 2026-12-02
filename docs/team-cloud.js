const teamCloud = (() => {
  const { databaseURL, apiKey } = TEAM_CLOUD_CONFIG;
  const enabled = /^https:\/\/[a-z\d-]+(?:\.[a-z\d-]+)?\.(?:firebaseio\.com|firebasedatabase\.app)$/i.test(databaseURL) && Boolean(apiKey);
  const sessionKey = 'mi-equipo-coach:' + databaseURL;
  const photos = new Map();
  const photoIds = new Map();
  let user, refreshing, saved, pending, syncing, blocked = false, retryTimer;

  function emptyTeam() {
    return { players: [], sessions: {}, exercises: [], schedule: [], matches: {} };
  }

  function remember(data) {
    user = data;
    try { sessionStorage.setItem(sessionKey, JSON.stringify(data)); } catch {}
  }

  async function request(url, options = {}) {
    return fetch(url, { cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000), ...options });
  }

  async function identity(path, fields) {
    const response = await request('https://identitytoolkit.googleapis.com/v1/accounts:' + path + '?key=' + encodeURIComponent(apiKey), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields)
    });
    if (!response.ok) throw new Error('No se pudo completar la solicitud. Comprueba los datos y la conexión.');
    return response.json();
  }

  async function token() {
    if (user.expires > Date.now() + 60000) return user.token;
    refreshing ||= (async () => {
      const response = await request('https://securetoken.googleapis.com/v1/token?key=' + encodeURIComponent(apiKey), {
        method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: user.refresh })
      });
      if (!response.ok) throw new Error('La sesión no se pudo renovar. Vuelve a entrar.');
      const data = await response.json();
      remember({ token: data.id_token, refresh: data.refresh_token, expires: Date.now() + data.expires_in * 1000 });
      return user.token;
    })().finally(() => { refreshing = undefined; });
    return refreshing;
  }

  async function database(path, options) {
    const url = new URL(databaseURL + '/' + path + '.json');
    url.searchParams.set('auth', await token());
    const response = await request(url, options);
    if (response.status === 401 || response.status === 403) throw new Error('Esta cuenta no tiene acceso al equipo o la sesión ha caducado.');
    if (!response.ok && response.status !== 412) throw new Error('No se pudo conectar con el equipo.');
    return response;
  }

  async function storePhoto(value) {
    if (!isPhoto(value)) return '';
    if (photoIds.has(value)) return photoIds.get(value);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    const id = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    await database('photos/' + id, { method: 'PUT', body: JSON.stringify(value), headers: { 'Content-Type': 'application/json' } });
    photos.set(id, value);
    photoIds.set(value, id);
    return id;
  }

  async function loadPhoto(id) {
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) return '';
    if (!photos.has(id)) {
      const value = await (await database('photos/' + id)).json();
      if (!isPhoto(value)) throw new Error('No se pudo cargar una foto del equipo.');
      photos.set(id, value);
      photoIds.set(value, id);
    }
    return photos.get(id);
  }

  async function mapPhotos(data, transform) {
    const result = structuredClone(data);
    for (const player of result.players) if (player.photo) player.photo = await transform(player.photo);
    for (const exercise of result.exercises) {
      if (!Array.isArray(exercise.photos)) continue;
      const images = [];
      for (const photo of exercise.photos) images.push(await transform(photo));
      exercise.photos = images.filter(Boolean);
    }
    return result;
  }

  async function decodeWorkspace(value, tag) {
    if (!tag) throw new Error('La base compartida no admite guardado seguro.');
    return { tag, version: value?.version, data: value ? await mapPhotos(JSON.parse(value.snapshot), loadPhoto) : emptyTeam() };
  }

  async function readWorkspace() {
    const response = await database('workspace', { headers: { 'X-Firebase-ETag': 'true' } });
    return decodeWorkspace(await response.json(), response.headers.get('etag'));
  }

  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  function equal(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((value, i) => equal(value, b[i]));
    if (!isObject(a) || !isObject(b)) return false;
    return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
  }

  function merge(base, local, remote) {
    if (equal(base, local)) return remote;
    if (equal(base, remote) || equal(local, remote)) return local;
    if (isObject(local) && isObject(remote) && (base === undefined || isObject(base))) {
      const keys = new Set([...Object.keys(remote), ...Object.keys(local)]);
      return Object.fromEntries([...keys]
        .map(key => [key, merge(base && Object.hasOwn(base, key) ? base[key] : undefined,
          Object.hasOwn(local, key) ? local[key] : undefined,
          Object.hasOwn(remote, key) ? remote[key] : undefined)])
        .filter(([, value]) => value !== undefined));
    }
    throw new Error('Otro entrenador cambió el mismo dato.');
  }

  function mergeTeam(base, local, remote) {
    const indexed = data => ({
      ...data,
      players: Object.fromEntries(data.players.map(player => [player.id, player])),
      exercises: Object.fromEntries(data.exercises.map(exercise => [exercise.id, exercise]))
    });
    const result = merge(indexed(base), indexed(local), indexed(remote));
    return { ...result, players: Object.values(result.players), exercises: Object.values(result.exercises) };
  }

  function paint(message, problem = '') {
    const bar = $('#team-sync');
    bar.hidden = false;
    bar.querySelector('[role="status"]').textContent = message;
    bar.querySelector('[data-retry]').hidden = problem !== 'retry';
    bar.querySelector('[data-conflict]').hidden = problem !== 'conflict';
    bar.querySelector('[data-backup]').hidden = !problem;
  }

  function refreshView() {
    // Leave open editors intact while another coach saves.
    if (!$('#modal').open && page !== 'ajustes' && !$('#app form')) render();
  }

  async function flush() {
    if (syncing || blocked || !pending) return;
    syncing = true;
    paint('Sincronizando…');
    let remote = saved;
    try {
      for (let attempt = 0; pending && attempt < 8; attempt++) {
        const local = pending;
        let combined;
        try {
          combined = mergeTeam(saved.data, local, remote.data);
        } catch {
          blocked = true;
          paint('Coinciden dos cambios sobre el mismo dato. Tus cambios siguen en esta pestaña.', 'conflict');
          return;
        }
        const data = await mapPhotos(combined, storePhoto);
        const version = crypto.randomUUID();
        const response = await database('workspace', {
          method: 'PUT',
          headers: { 'If-Match': remote.tag, 'X-Firebase-ETag': 'true', 'Content-Type': 'application/json' },
          body: JSON.stringify({ version, snapshot: JSON.stringify(data) })
        });
        if (response.status === 412) {
          remote = await decodeWorkspace(await response.json(), response.headers.get('etag'));
          continue;
        }
        const tag = response.headers.get('etag');
        if (!tag) throw new Error('No se recibió la confirmación del guardado.');
        saved = remote = { tag, version, data: combined };
        if (local === pending) {
          pending = undefined;
          const changed = !equal(db, combined);
          db = structuredClone(combined);
          if (changed) refreshView();
        } else {
          try {
            pending = mergeTeam(local, pending, combined);
            db = structuredClone(pending);
          } catch {
            blocked = true;
            paint('Coinciden dos cambios sobre el mismo dato. Tus cambios siguen en esta pestaña.', 'conflict');
            return;
          }
        }
      }
      paint(pending ? 'Hay cambios pendientes.' : 'Equipo sincronizado', pending ? 'retry' : '');
    } catch {
      paint('Cambios pendientes. Puedes reintentar o descargar una copia.', 'retry');
    } finally {
      syncing = false;
    }
  }

  function save() {
    if (!saved) return false;
    pending = JSON.parse(JSON.stringify(db));
    if (!blocked) {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(flush, 150);
    }
    return true;
  }

  async function pull() {
    if (!saved || document.hidden || pending || syncing || $('#modal').open || page === 'ajustes' || $('#app form')) return;
    const original = saved;
    try {
      const version = await (await database('workspace/version')).json();
      if (version === (original.version ?? null)) return;
      const remote = await readWorkspace();
      if (saved !== original || pending || syncing || $('#modal').open || page === 'ajustes' || $('#app form')) return;
      saved = remote;
      db = structuredClone(remote.data);
      render();
    } catch {}
  }

  async function loadTeam() {
    saved = await readWorkspace();
    db = structuredClone(saved.data);
    $('header').hidden = false;
    $('#nav').hidden = false;
    $('#team-sync').innerHTML = `<span role="status"></span>
      <button class="small secondary" data-retry hidden>Reintentar</button>
      <button class="small secondary" data-backup hidden>Descargar copia</button>
      <button class="small secondary" data-conflict hidden>Cargar del equipo</button>
      <button class="small secondary" data-logout>Cerrar sesión</button>`;
    $('#team-sync [data-retry]').onclick = flush;
    $('#team-sync [data-backup]').onclick = exportData;
    $('#team-sync [data-conflict]').onclick = async () => {
      if (!confirm('¿Descartar los cambios pendientes de esta pestaña y cargar la versión del equipo?')) return;
      try {
        saved = await readWorkspace();
        db = structuredClone(saved.data);
        pending = undefined;
        blocked = false;
        paint('Equipo sincronizado');
        refreshView();
      } catch {
        paint('No se pudo cargar la versión del equipo.', 'conflict');
      }
    };
    $('#team-sync [data-logout]').onclick = () => {
      if (pending && !confirm('Hay cambios pendientes. ¿Cerrar sesión y descartarlos?')) return;
      try { sessionStorage.removeItem(sessionKey); } catch {}
      location.reload();
    };
    paint('Equipo sincronizado');
    render();
  }

  function loginForm() {
    $('#app').innerHTML = `<section class="card coach-login">
      <h2>Acceso de entrenadores</h2>
      <form><label>Correo electrónico<input name="email" type="email" autocomplete="username" required></label>
      <label>Contraseña<input name="password" type="password" autocomplete="current-password" required></label>
      <div class="actions"><button type="submit">Entrar</button>
      <button type="button" class="secondary" data-reset>Restablecer contraseña</button></div>
      <p class="note" role="status"></p></form></section>`;
    const form = $('#app form');
    const status = form.querySelector('[role="status"]');
    form.onsubmit = async event => {
      event.preventDefault();
      if (form.dataset.busy) return;
      const fields = new FormData(form);
      form.dataset.busy = 'true';
      status.textContent = 'Conectando…';
      try {
        const data = await identity('signInWithPassword', { email: fields.get('email'), password: fields.get('password'), returnSecureToken: true });
        remember({ token: data.idToken, refresh: data.refreshToken, expires: Date.now() + data.expiresIn * 1000 });
        await loadTeam();
      } catch (error) {
        try { sessionStorage.removeItem(sessionKey); } catch {}
        status.textContent = error.message;
      } finally {
        form.reset();
        delete form.dataset.busy;
      }
    };
    form.querySelector('[data-reset]').onclick = async () => {
      if (!form.elements.email.reportValidity()) return;
      try {
        await identity('sendOobCode', { requestType: 'PASSWORD_RESET', email: form.elements.email.value });
        status.textContent = 'Si el correo está registrado, recibirás un enlace.';
      } catch (error) {
        status.textContent = error.message;
      }
    };
  }

  async function start() {
    if (!enabled) return render();
    $('header').hidden = true;
    $('#nav').hidden = true;
    try { user = JSON.parse(sessionStorage.getItem(sessionKey)); } catch {}
    if (user) {
      try { await loadTeam(); } catch { loginForm(); }
    } else loginForm();
    setInterval(pull, 20000);
    window.addEventListener('focus', pull);
    window.addEventListener('online', flush);
    window.addEventListener('beforeunload', event => {
      if (pending) { event.preventDefault(); event.returnValue = true; }
    });
  }

  return { enabled, start, save };
})();
