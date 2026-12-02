# Activar el equipo compartido

1. Crea un proyecto en la [consola de Firebase](https://console.firebase.google.com/) y mantén el plan **Spark**. Google Analytics es opcional.
2. En **Authentication**, activa **Correo electrónico/contraseña**. En **Users**, crea las tres cuentas y copia sus UID. Cada entrenador puede cambiar su contraseña con el enlace de recuperación.
3. En **Realtime Database**, crea la base en modo bloqueado. Publica el contenido de `database.rules.json` en la pestaña **Rules**. En **Data**, añade el objeto `coaches` con los tres UID como claves y el booleano `true` como valor en cada una. Solo esas cuentas podrán leer y editar el equipo.
4. Añade una aplicación web desde **Configuración del proyecto**. Copia la URL de Realtime Database y la `apiKey` web pública en `docs/cloud-config.js`. No hace falta descargar una cuenta de servicio.
5. Antes de publicar la configuración, exporta la copia de seguridad desde el dispositivo que tenga la plantilla y las asistencias. En la app compartida, entra con una de las cuentas e importa esa copia una vez desde **Ajustes**. Comprueba después que otra de las cuentas ve la misma plantilla.

Los cambios compartidos requieren conexión para sincronizar. Si la conexión se interrumpe, la app conserva los cambios pendientes en la pestaña y permite reintentar o descargar una copia.
