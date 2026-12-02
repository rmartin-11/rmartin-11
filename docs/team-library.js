const MAX_EXERCISE_PHOTOS = 4;
const PHOTO_TYPES = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
let playerQuery = '';

function isPhoto(value) {
  return typeof value === 'string' && PHOTO_TYPES.test(value);
}

function exercisePhotos(exercise) {
  return Array.isArray(exercise.photos) ? exercise.photos.filter(isPhoto) : [];
}

async function resizePhoto(file, maxSide) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.76);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function saveLibraryRecord(collection, record) {
  const previous = db[collection];
  const editing = previous.some(item => item.id === record.id);
  db[collection] = editing
    ? previous.map(item => item.id === record.id ? record : item)
    : [...previous, record];
  if (!save()) {
    db[collection] = previous;
    return;
  }
  closeModal();
  render();
}

async function savePhotoForm(event, onSave) {
  event.preventDefault();
  const form = event.currentTarget;
  if (form.dataset.saving) return;
  const submit = form.querySelector('button[type="submit"]');
  const message = form.querySelector('.photo-message');
  form.dataset.saving = 'true';
  submit.disabled = true;
  message.textContent = '';
  try {
    await onSave(form, new FormData(form));
  } catch (error) {
    message.textContent = error.message || 'No se ha podido abrir la foto.';
  } finally {
    delete form.dataset.saving;
    submit.disabled = false;
  }
}

async function preparePhoto(file, size) {
  try {
    return await resizePhoto(file, size);
  } catch {
    throw new Error('No se ha podido abrir la foto. Prueba con un archivo JPG, PNG o WebP.');
  }
}

function searchKey(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es');
}

function playerAvatar(player, size = '') {
  const initials = String(player.name || '').trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('');
  return `<span class="player-avatar ${size}" aria-hidden="true">${isPhoto(player.photo)
    ? `<img src="${player.photo}" alt="" loading="lazy">`
    : esc(initials.toLocaleUpperCase('es'))}</span>`;
}

function team() {
  const count = db.players.length;
  return `<div class="page-heading">
    <div><h2>Equipo</h2><p class="heading-detail">${count} ${count === 1 ? 'jugador' : 'jugadores'}</p></div>
    <button onclick="playerForm()">Añadir jugador</button>
  </div>
  ${count ? `<label class="player-search">Buscar en la plantilla
    <input type="search" value="${esc(playerQuery)}" placeholder="Nombre, dorsal o posición" oninput="filterPlayers(this.value)">
  </label>` : ''}
  <div id="playerList" class="player-list">${playerRows()}</div>
  ${count ? '<button class="secondary roster-summary" onclick="monthly()">Resumen mensual</button>' : ''}`;
}

function filterPlayers(value) {
  playerQuery = value;
  $('#playerList').innerHTML = playerRows();
}

function playerRows() {
  const query = searchKey(playerQuery).trim().replace(/^#/, '');
  const players = db.players
    .filter(player => query.split(/\s+/).every(term => searchKey([
      player.name, player.number, ...positionList(player.positions)
    ].join(' ')).includes(term)))
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  if (!players.length) {
    const message = db.players.length ? 'No hay jugadores que coincidan con la búsqueda.' : 'Todavía no hay jugadores.';
    return `<p class="empty">${message}</p>`;
  }
  return players.map(player => {
    const positions = positionList(player.positions);
    const subtitle = positions.length > 1 ? `${positions[0]} y ${positions.length - 1} más` : positions[0];
    return `<button class="player-row" data-id="${esc(player.id)}" onclick="playerDetail(this.dataset.id)">
      ${playerAvatar(player)}
      <span class="player-row-info"><strong>${esc(player.name)}</strong>
        ${subtitle ? `<span>${esc(subtitle)}</span>` : ''}</span>
      ${player.number === '' || player.number == null ? '' : `<span class="player-number" aria-label="Dorsal ${esc(player.number)}">${esc(player.number)}</span>`}
      <span class="row-arrow" aria-hidden="true"></span>
    </button>`;
  }).join('');
}

function playerDetail(pid) {
  const player = db.players.find(item => item.id === pid);
  const positions = positionList(player.positions);
  const history = readPlayerHistory(pid);
  modal(`<div class="player-profile">${playerAvatar(player, 'profile-avatar')}<h2>${esc(player.name)}</h2></div>
    <dl class="player-details">
      <div><dt>Dorsal</dt><dd>${esc(player.number === '' || player.number == null ? 'Sin dorsal' : player.number)}</dd></div>
      <div><dt>Año</dt><dd>${esc(player.year || 'Sin indicar')}</dd></div>
      <div><dt>Posiciones</dt><dd>${esc(positions.join(', ') || 'Sin indicar')}</dd></div>
      <div><dt>Convocatoria</dt><dd>${player.unavailable ? 'No disponible' : 'Disponible'}</dd></div>
    </dl>
    <div class="actions">
      <button data-id="${esc(pid)}" onclick="playerForm(this.dataset.id)">Editar ficha</button>
      <button class="secondary" onclick="closeModal()">Cerrar</button>
    </div>
    ${playerHistory(history)}`);
  bindHistoryPagination(history.entries);
}

const HISTORY_LABELS = {
  present: 'Presente',
  late: 'Retraso',
  justified: 'Justificada',
  absent: 'Sin justificar'
};
const HISTORY_DATE = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
const HISTORY_PAGE_SIZE = 10;

function readPlayerHistory(pid) {
  const entries = [];
  const totals = { present: 0, late: 0, justified: 0, absent: 0 };
  for (const [date, session] of Object.entries(db.sessions)) {
    const recorded = session?.attendance?.[pid];
    const status = Object.hasOwn(HISTORY_LABELS, recorded) ? recorded : '';
    const note = session?.notes?.[pid];
    if ((!status && !note) || Number.isNaN(dateObj(date).getTime())) continue;

    if (status) totals[status]++;
    entries.push({ date, status, note, delay: Number(session?.delays?.[pid]) });
  }
  entries.sort((a, b) => b.date.localeCompare(a.date));
  return { entries, totals };
}

function playerHistory({ entries, totals }) {
  const pageCount = Math.ceil(entries.length / HISTORY_PAGE_SIZE);
  return `<section class="player-history" aria-labelledby="player-history-title">
    <h3 id="player-history-title">Historial de entrenos</h3>
    ${entries.length ? `
      <dl class="history-totals" aria-label="Totales de asistencia">
        <div><dt>Asistencias</dt><dd>${totals.present + totals.late}</dd></div>
        <div><dt>Retrasos</dt><dd>${totals.late}</dd></div>
        <div><dt>Faltas</dt><dd>${totals.justified + totals.absent}</dd></div>
      </dl>
      ${pageCount > 1 ? `<div class="history-pagination" role="group" aria-label="Páginas del historial">
        <button type="button" class="secondary small" data-history-step="-1" aria-controls="history-records" aria-disabled="true">Anterior</button>
        <span class="muted" role="status">Página 1 de ${pageCount}</span>
        <button type="button" class="secondary small" data-history-step="1" aria-controls="history-records" aria-disabled="false">Siguiente</button>
      </div>` : ''}
      <ul id="history-records" class="history-list" aria-label="Entrenos registrados">${historyPageRows(entries, 0)}</ul>
    ` : '<p class="history-empty">Todavía no hay registros de entreno para este jugador.</p>'}
  </section>`;
}

function historyPageRows(entries, page) {
  const first = page * HISTORY_PAGE_SIZE;
  return entries.slice(first, first + HISTORY_PAGE_SIZE).map(playerHistoryRow).join('');
}

function bindHistoryPagination(entries) {
  const controls = $('.history-pagination');
  if (!controls) return;

  const records = $('#history-records');
  const previous = controls.querySelector('[data-history-step="-1"]');
  const next = controls.querySelector('[data-history-step="1"]');
  const status = controls.querySelector('[role="status"]');
  const pageCount = Math.ceil(entries.length / HISTORY_PAGE_SIZE);
  let page = 0;
  controls.addEventListener('click', event => {
    const button = event.target.closest('button[data-history-step]');
    if (!button || button.getAttribute('aria-disabled') === 'true') return;

    page += Number(button.dataset.historyStep);
    records.innerHTML = historyPageRows(entries, page);
    previous.setAttribute('aria-disabled', page === 0);
    next.setAttribute('aria-disabled', page === pageCount - 1);
    status.textContent = `Página ${page + 1} de ${pageCount}`;
  });
}

function playerHistoryRow({ date, status, note, delay }) {
  const minutes = status === 'late' && Number.isFinite(delay) && delay > 0 ? ` · ${delay} min` : '';
  return `<li>
    <div class="history-entry">
      <time datetime="${esc(date)}">${HISTORY_DATE.format(dateObj(date))}</time>
      <span class="history-status" data-status="${status}">${HISTORY_LABELS[status] || 'Sin registrar'}${minutes}</span>
    </div>
    ${note ? `<p class="history-note">${esc(note)}</p>` : ''}
  </li>`;
}

function playerForm(pid) {
  const player = db.players.find(item => item.id === pid) || {};
  const selectedPositions = positionList(player.positions).map(searchKey);
  modal(`<h2>${player.id ? 'Editar jugador' : 'Nuevo jugador'}</h2>
    <form data-id="${esc(pid || '')}" onsubmit="savePlayer(event)">
      <label>Nombre<input name="name" required maxlength="80" value="${esc(player.name || '')}"></label>
      <div class="grid form-grid">
        <label>Dorsal<input name="number" type="number" min="0" max="999" value="${esc(player.number ?? '')}"></label>
        <label>Año<select name="year"><option value="">Sin indicar</option>
          <option ${player.year === 'Primer año' ? 'selected' : ''}>Primer año</option>
          <option ${player.year === 'Segundo año' ? 'selected' : ''}>Segundo año</option>
        </select></label>
      </div>
      <fieldset class="positions"><legend>Posiciones</legend>
        <div class="position-grid">${positionOptions(player).map(position => `<label class="position-option">
          <input type="checkbox" name="positions" value="${esc(position)}" ${selectedPositions.includes(searchKey(position)) ? 'checked' : ''}>
          <span>${esc(position)}</span></label>`).join('')}</div>
      </fieldset>
      <label class="check"><input type="checkbox" name="unavailable" ${player.unavailable ? 'checked' : ''}> No disponible para convocatorias</label>
      <label>Foto (opcional)<input name="photo" type="file" accept="image/*"></label>
      ${isPhoto(player.photo) ? `<div class="photo-edit">${playerAvatar(player)}<label class="check"><input type="checkbox" name="removePhoto"> Quitar foto actual</label></div>` : ''}
      <p class="photo-message" role="status"></p>
      <div class="actions">
        <button type="submit">Guardar</button>
        <button type="button" class="secondary" onclick="closeModal()">Cancelar</button>
        ${player.id ? `<button type="button" class="danger" data-id="${esc(pid)}" onclick="deletePlayer(this.dataset.id)">Eliminar</button>` : ''}
      </div>
    </form>`);
}

function savePlayer(event) {
  return savePhotoForm(event, async (form, fields) => {
    const name = fields.get('name').trim();
    if (!name) throw new Error('Escribe el nombre del jugador.');
    const previous = db.players.find(player => player.id === form.dataset.id);
    const file = fields.get('photo');
    const photo = file.size ? await preparePhoto(file, 360) : fields.has('removePhoto') ? '' : previous?.photo;
    if (!form.isConnected || !$('#modal').open) return;
    saveLibraryRecord('players', {
      ...previous, id: previous?.id || id(), name, number: fields.get('number'), year: fields.get('year'),
      positions: fields.getAll('positions').join(', '), unavailable: fields.has('unavailable'), photo
    });
  });
}

function exercises() {
  return `<div class="page-heading"><h2>Ejercicios</h2><button onclick="exerciseForm()">Añadir ejercicio</button></div>
    <div class="exercise-list">${db.exercises.length ? db.exercises.map(exerciseCard).join('') :
      '<p class="empty">Todavía no hay ejercicios en la biblioteca.</p>'}</div>`;
}

function exerciseCard(exercise) {
  const detail = [exercise.goal, exercise.duration ? `${exercise.duration} min` : ''].filter(Boolean).join(' · ');
  const photos = exercisePhotos(exercise);
  return `<article class="card exercise-card">
    <div class="page-heading"><h3>${esc(exercise.name)}</h3>
      <button class="secondary small" data-id="${esc(exercise.id)}" onclick="exerciseForm(this.dataset.id)">Editar</button></div>
    ${detail ? `<p class="exercise-meta">${esc(detail)}</p>` : ''}
    ${exercise.description ? `<p class="exercise-description">${esc(exercise.description)}</p>` : ''}
    ${photos.length ? `<div class="exercise-photos">${photos.map((photo, i) => `<button data-id="${esc(exercise.id)}"
        onclick="viewExercisePhoto(this.dataset.id,${i})" aria-label="Ver foto ${i + 1} de ${esc(exercise.name)}">
        <img src="${photo}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
  </article>`;
}

function viewExercisePhoto(eid, index) {
  const exercise = db.exercises.find(item => item.id === eid);
  const photos = exercisePhotos(exercise);
  modal(`<h2>${esc(exercise.name)}</h2>
    <img class="exercise-photo-full" src="${photos[index]}" alt="Foto ${index + 1} de ${photos.length}">
    <button class="secondary" onclick="closeModal()">Cerrar</button>`);
}

function exerciseForm(eid) {
  const exercise = db.exercises.find(item => item.id === eid) || {};
  const photos = exercisePhotos(exercise);
  modal(`<h2>${exercise.id ? 'Editar ejercicio' : 'Nuevo ejercicio'}</h2>
    <form data-id="${esc(eid || '')}" onsubmit="saveExercise(event)">
      <label>Nombre<input name="name" required value="${esc(exercise.name || '')}"></label>
      <label>Objetivo<input name="goal" value="${esc(exercise.goal || '')}"></label>
      <label>Duración en minutos<input name="duration" type="number" min="1" value="${esc(exercise.duration || '')}"></label>
      <label>Cómo se hace, material y variantes<textarea name="description">${esc(exercise.description || '')}</textarea></label>
      <label>Fotos (opcional)<input name="photos" type="file" accept="image/*" multiple aria-describedby="photo-limit"></label>
      <p class="note" id="photo-limit">Hasta ${MAX_EXERCISE_PHOTOS} fotos por ejercicio.</p>
      ${photos.map((photo, i) => `<div class="photo-edit"><img src="${photo}" alt="">
        <label class="check"><input type="checkbox" name="removePhoto" value="${i}"> Quitar foto ${i + 1}</label></div>`).join('')}
      <p class="photo-message" role="status"></p>
      <div class="actions">
        <button type="submit">Guardar</button>
        <button type="button" class="secondary" onclick="closeModal()">Cancelar</button>
        ${exercise.id ? `<button type="button" class="danger" data-id="${esc(eid)}" onclick="deleteExercise(this.dataset.id)">Eliminar</button>` : ''}
      </div>
    </form>`);
}

function saveExercise(event) {
  return savePhotoForm(event, async (form, fields) => {
    const name = fields.get('name').trim();
    if (!name) throw new Error('Escribe el nombre del ejercicio.');
    const previous = db.exercises.find(exercise => exercise.id === form.dataset.id);
    const removed = new Set(fields.getAll('removePhoto').map(Number));
    const photos = exercisePhotos(previous || {}).filter((_, i) => !removed.has(i));
    const files = fields.getAll('photos').filter(file => file.size);
    if (files.length + photos.length > MAX_EXERCISE_PHOTOS) {
      throw new Error(`Puedes guardar hasta ${MAX_EXERCISE_PHOTOS} fotos por ejercicio.`);
    }
    for (const file of files) photos.push(await preparePhoto(file, 1080));
    if (!form.isConnected || !$('#modal').open) return;
    saveLibraryRecord('exercises', {
      ...previous, id: previous?.id || id(), name, goal: fields.get('goal').trim(),
      duration: fields.get('duration'), description: fields.get('description').trim(), photos
    });
  });
}
