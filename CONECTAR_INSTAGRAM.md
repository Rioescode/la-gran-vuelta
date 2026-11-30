# Conectar La Gran Vuelta con Instagram

El globo cuenta solo los comentarios de tus videos con la **API oficial de Instagram**.
Solo lee: no publica, no responde y no toca nada de tu cuenta.

## Lo que necesitas (una sola vez, unos 15 minutos)

1. **Cuenta profesional.** En la app de Instagram, en @lagranvuelta_: Configuración → Tipo de cuenta y herramientas → *Cambiar a cuenta profesional* → **Creador**. No hace falta página de Facebook.
2. **App de Meta.** Entra a <https://developers.facebook.com/apps> con tu Facebook → **Crear app**.
   - Caso de uso: el de **Instagram** (*Administrar mensajes y contenido en Instagram*).
   - Nombre: por ejemplo «La Gran Vuelta globo». Se queda en *modo desarrollo*; para tu propia cuenta no necesita revisión de Meta.
3. **Token.** Dentro de la app: *Casos de uso → Instagram → Configuración de la API con inicio de sesión de Instagram* → **Generar tokens de acceso** → *Agregar cuenta* → inicia sesión con @lagranvuelta_ y acepta los permisos (`instagram_business_basic` e `instagram_business_manage_comments`). Copia el token.
   *(Los nombres de los menús de Meta cambian a veces; busca «Generar token» en la sección de Instagram.)*
4. **Pégalo en tu PC.** En esta carpeta copia `.env.example` como `.env` y pega el token en `IG_TOKEN=`.
   **No lo pegues en el chat ni lo compartas:** con ese token se pueden leer tus comentarios.

## Probar

```powershell
cd "E:\VIDEOS INSTA\la-gran-vuelta\juego-web"
python ig_sync.py --compare ../ep04/standings.json
```

Te dice cuántos posts y corredores encontró, el top 5, y en qué cuentas el número es distinto al de tu conteo a mano (ep04).
Escribe `data.js` (lo que lee el globo) y `standings_live.json` (la misma forma que `epNN/standings.json`, sirve también para los episodios).

## Reglas que aplica

- 1 comentario (o respuesta) = 1 hora corriendo = 10 km.
- Cuentan los posts desde `IG_SINCE` (29/11/2026). Tus propios comentarios no cuentan (`IG_EXCLUDE`).
- Empate: va delante quien comentó primero.
- El token dura 60 días; el script lo renueva solo una vez por semana mientras se use.

## Lo que Instagram NO deja contar por persona

Quién te sigue, quién compartió, quién guardó y quién dio like. Por eso **el primer comentario es la entrada a la carrera**.
Las menciones en historias sí se pueden detectar, pero necesitan un servidor en internet (siguiente paso, con el hosting).
