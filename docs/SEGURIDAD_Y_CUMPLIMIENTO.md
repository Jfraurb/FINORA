# Seguridad y cumplimiento

## Implementado

- **Contraseñas** con `scrypt` y sal por usuario. Mínimo 10 caracteres con letras y números. Limitación de intentos de acceso.
- **Sesiones**:
  - Token aleatorio de 256 bits.
  - En base de datos solo se guarda su hash SHA-256.
  - Cookie `httpOnly`, `SameSite=Lax` y `Secure` en producción.
  - Al cambiar la contraseña se cierran las demás sesiones (la actual se mantiene).
- **Recuperación de cuenta**:
  - Código de recuperación de un solo uso (~99 bits), mostrado una vez al registrarse; solo se guarda su hash. Se puede regenerar confirmando la contraseña.
  - Al usarlo se cambia la contraseña, se cierran todas las sesiones y se emite un código nuevo. Intentos limitados por email y por IP.
  - Enlace por email opcional (Resend): token de un solo uso, caduca en 1 hora, solo se guarda su hash, el enlace se construye con `APP_URL` (nunca con la cabecera Host) y la respuesta no revela si el email existe. Desactivado si no hay proveedor configurado.
- **Movimientos recurrentes**: cada ocurrencia se registra como mucho una vez (compare-and-set sobre `next_date`), con auditoría (`actor: system` en los automáticos) y aviso al usuario. Lo que necesita un tipo de cambio no se registra solo: queda pendiente de revisión.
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

- Base de datos: PostgreSQL gestionado (Neon) con TLS y cifrado en reposo del proveedor. Revisar la retención de copias de seguridad del plan y firmar el DPA.
- Segundo factor (TOTP o passkeys). Activar la recuperación por email cuando haya un dominio propio.
- Para Open Banking: contrato con un AISP regulado, flujo de consentimiento y renovación a 180 días.
- Para mercados: licencias de datos con derecho de redistribución.
- Registro de actividades de tratamiento y evaluación de impacto (EIPD) por tratar datos financieros. Revisar y publicar los borradores de [política de privacidad](legal/POLITICA_DE_PRIVACIDAD.md) y [aviso legal](legal/AVISO_LEGAL.md).
- Revisión de seguridad externa (pentest).
