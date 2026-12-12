> **BORRADOR — NO PUBLICAR TODAVÍA.** Este texto no está enlazado en la app.
> Rellena los campos entre `[corchetes]`, revisa cada apartado y, antes de abrir
> FINORA a otras personas, haz que lo revise un profesional (abogado o DPO).
> Describe lo que la app hace **hoy**. Si añades proveedores o funciones, actualízalo.

# Política de privacidad de FINORA

Última actualización: [FECHA]

## 1. Quién es el responsable de tus datos

- **Responsable:** [NOMBRE Y APELLIDOS o RAZÓN SOCIAL]
- **NIF/CIF:** [NIF]
- **Domicilio:** [DIRECCIÓN POSTAL]
- **Email de contacto para privacidad:** [EMAIL DE CONTACTO]
- **Delegado de protección de datos:** [no designado / NOMBRE Y CONTACTO]

## 2. Qué datos tratamos

| Categoría | Ejemplos | Origen |
|---|---|---|
| Datos de la cuenta | Email, nombre (opcional), contraseña (solo guardamos un resumen cifrado irreversible, nunca la contraseña), código de recuperación (también solo un resumen irreversible) | Tú, al registrarte |
| Datos financieros que introduces | Cuentas y saldos, movimientos, categorías, presupuestos, objetivos, activos, deudas, inversiones, movimientos recurrentes, tipos de cambio y precios que registras | Tú, a mano o importando archivos |
| Perfil financiero | Respuestas al test inicial (edad, situación laboral, ingresos, gastos, patrimonio, experiencia y tolerancia al riesgo) y el informe que generamos con ellas | Tú |
| Datos técnicos y de seguridad | Sesiones abiertas (identificador cifrado, fecha, navegador), registro de actividad de tu cuenta (auditoría), dirección IP en los registros del servidor | Generados al usar el servicio |

**No pedimos ni guardamos** contraseñas de tu banco ni de tu bróker, datos de tarjetas, ni datos de categorías especiales (salud, ideología, etc.). No conectamos con tu banco: hoy todos los datos los introduces tú.

## 3. Para qué los usamos y con qué base legal

| Finalidad | Base legal (RGPD) |
|---|---|
| Prestarte el servicio: guardar tus datos, calcular indicadores, presupuestos, alertas, informes y simulaciones | Ejecución del contrato (art. 6.1.b) |
| Responder a tus preguntas con el asistente de IA, si lo usas (ver apartado 5) | Ejecución del contrato (art. 6.1.b) |
| Seguridad: proteger el acceso, evitar fraudes y abusos y mantener un registro de auditoría | Interés legítimo (art. 6.1.f) |
| Recuperar tu cuenta si olvidas la contraseña | Ejecución del contrato (art. 6.1.b) |
| Cumplir obligaciones legales | Obligación legal (art. 6.1.c) |

No usamos tus datos para publicidad, no elaboramos perfiles con fines comerciales y **no vendemos ni cedemos tus datos**. Las recomendaciones de la app son orientativas: no tomamos decisiones automatizadas con efectos jurídicos sobre ti (art. 22 RGPD).

## 4. Quién más trata tus datos (encargados del tratamiento)

Para funcionar, FINORA usa estos proveedores, que tratan los datos solo siguiendo nuestras instrucciones:

| Proveedor | Para qué | Ubicación |
|---|---|---|
| Render (Render Services, Inc.) | Alojamiento de la aplicación | [REGIÓN DEL SERVICIO EN RENDER, p. ej. Frankfurt (UE)] |
| Neon (Neon, Inc.) | Base de datos donde se guardan tus datos | [REGIÓN DE LA BASE DE DATOS, p. ej. Frankfurt (UE)] |
| Anthropic (Anthropic, PBC) | Asistente de IA, **solo si está activado y le haces una pregunta** | EE. UU. |
| [Resend (Resend, Inc.)] | [Envío del email de recuperación de contraseña, **solo si está activado**] | [EE. UU.] |

Cuando un proveedor está fuera del Espacio Económico Europeo, la transferencia se ampara en [el Marco de Privacidad de Datos UE-EE. UU. / las cláusulas contractuales tipo de la Comisión Europea]. [COMPROBAR CON CADA PROVEEDOR Y FIRMAR SU ACUERDO DE ENCARGO DEL TRATAMIENTO (DPA).]

## 5. El asistente de IA

Si el asistente de IA está activado y le haces una pregunta, enviamos al proveedor de IA tu pregunta y un **resumen de tus cifras**: totales de ingresos, gastos y ahorro por mes, presupuestos, patrimonio por tipos, nombres de tus categorías, objetivos y pagos recurrentes detectados, y tu perfil de riesgo. **No enviamos** tu nombre, tu email ni el detalle de cada movimiento. [CONFIRMAR LAS CONDICIONES DEL PROVEEDOR: retención y si usa o no los datos para entrenar modelos.]

Si el asistente no está activado, las respuestas se calculan en nuestro servidor sin enviar nada a terceros.

## 6. Cuánto tiempo guardamos tus datos

- **Mientras tengas la cuenta.** Si la eliminas (Ajustes → Cuenta → Eliminar), borramos de inmediato tu cuenta y todos tus datos financieros.
- **Copias de seguridad del proveedor de base de datos:** pueden conservar los datos hasta [PLAZO SEGÚN EL PLAN DE NEON] antes de desaparecer.
- **Registros técnicos del servidor:** [PLAZO, p. ej. 30 días].
- **Entorno de demostración:** los usuarios demo y sus datos ficticios se borran a las 24 horas.
- **Enlaces de recuperación por email:** caducan a la hora y solo sirven una vez.

## 7. Tus derechos

Puedes ejercer en cualquier momento tus derechos de **acceso, rectificación, supresión, oposición, limitación del tratamiento y portabilidad**:

- **Desde la propia app:** Ajustes → Cuenta → «Descargar todos mis datos» (portabilidad, en formato JSON) y «Eliminar cuenta» (supresión). Puedes corregir cualquier dato directamente.
- **Por email:** escribiendo a [EMAIL DE CONTACTO] indicando qué derecho quieres ejercer. Te responderemos en el plazo máximo de un mes.

Si consideras que no hemos atendido bien tu solicitud, puedes reclamar ante la **Agencia Española de Protección de Datos** (www.aepd.es).

## 8. Seguridad

- Conexión cifrada (HTTPS).
- Contraseñas y códigos de recuperación guardados solo como resúmenes irreversibles (scrypt / SHA-256).
- Sesiones con cookie protegida (`HttpOnly`, `Secure`, `SameSite`) y protección frente a peticiones de otros sitios (CSRF).
- Límite de intentos de acceso y de recuperación.
- Cada usuario solo puede acceder a sus propios datos; registro de auditoría de los cambios.

Ningún sistema es infalible. Si detectamos una brecha de seguridad que afecte a tus datos, lo notificaremos a la AEPD y, cuando proceda, a ti, en los plazos legales.

## 9. Cookies

FINORA solo usa **una cookie técnica** (`finora_session`) imprescindible para mantener tu sesión iniciada, y guarda en tu navegador tu preferencia de tema (claro/oscuro). No usamos cookies de análisis, publicidad ni de terceros. Por eso no mostramos un banner de cookies (art. 22.2 LSSI).

## 10. Menores

FINORA está dirigida a mayores de [14/18] años. [REVISAR: si se admite a menores de 14 años, hace falta el consentimiento de sus padres o tutores.]

## 11. Cambios en esta política

Si cambiamos esta política de forma relevante, te avisaremos en la app antes de que el cambio se aplique.
