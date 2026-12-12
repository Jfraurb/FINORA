# Seguridad y cumplimiento

## Implementado

- **Contraseñas** con `scrypt` y sal por usuario. Mínimo 10 caracteres con letras y números. Limitación de intentos de acceso.
- **Sesiones**:
  - Token aleatorio de 256 bits.
  - En base de datos solo se guarda su hash SHA-256.
  - Cookie `httpOnly`, `SameSite=Lax` y `Secure` en producción.
  - Al cambiar la contraseña se cierran las demás sesiones.
- **CSRF**: toda petición no GET a `/api` exige la cabecera `X-Finora-Request`, que un formulario de otro sitio no puede enviar.
- **Cabeceras de seguridad**: CSP restrictiva, `X-Frame-Options: DENY`, `nosniff` y `Referrer-Policy`.
- **Aislamiento**: cada consulta filtra por `user_id` y cada recurso se comprueba como propio. Hay tests que intentan leer y modificar datos de otro usuario.
- **Validación** de todas las entradas con zod. Las consultas SQL son siempre parametrizadas.
- **Secretos solo en servidor**: la clave de IA nunca llega al navegador. Nunca se piden ni guardan claves bancarias ni de brókers, y nunca se ejecutan órdenes.
- **Auditoría** de cambios, importaciones, exportaciones, consultas a la IA y ajustes de conciliación.
- **RGPD**:
  - Consentimiento explícito al registrarse.
  - Exportación completa en JSON (art. 20).
  - Borrado definitivo en cascada (art. 17).
  - Minimización: no se recogen datos que no se usen.
- **Entorno demo** aislado en usuarios `is_demo`, con datos marcados como ficticios en la interfaz y en los PDF. Se elimina a las 24 h.

## Límites regulatorios respetados en el producto

- FINORA INVEST trabaja solo con **clases de activo** y escenarios educativos. Recomendar instrumentos concretos requeriría una entidad autorizada por la CNMV y queda fuera.
- FINORA TAX muestra estimaciones con avisos y no presenta liquidaciones oficiales.
- No se presenta ningún precio como tiempo real: los precios manuales se muestran como «manual» con fecha y hora.
- Las suscripciones se pueden marcar como «canceladas por mí»; FINORA no afirma cancelarlas.
- La puntuación de salud se declara orientativa y se marca como incompleta cuando faltan datos.

## Pendiente antes de producción pública

- Despliegue tras HTTPS (TLS) y copia de seguridad cifrada de la base de datos.
- Cifrado en reposo del volumen de datos (o migración a PostgreSQL gestionado con cifrado).
- Segundo factor (TOTP o passkeys) y recuperación de contraseña por correo, que requiere un proveedor de email.
- Para Open Banking: contrato con un AISP regulado, flujo de consentimiento y renovación a 180 días.
- Para mercados: licencias de datos con derecho de redistribución.
- Registro de actividades de tratamiento, política de privacidad y evaluación de impacto (EIPD) por tratar datos financieros.
- Revisión de seguridad externa (pentest).
