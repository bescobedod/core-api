export const pagina = (titulo, mensaje, boton = '', imagen = 'https://pinulito.com.sv/wp-content/uploads/2026/01/LOGO-PINULITO-POLLO-FRITO.webp') => `
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${titulo}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }

  body {
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
    background: #fff;
    color: #1f2937;
  }

  .contenedor {
    display: grid;
    grid-template-columns: 1fr 1fr;
    min-height: 100vh;
    min-height: 100dvh;
  }

  /* El degradado se ve si la imagen no carga */
  .imagen {
    background: url('${imagen}') center / cover no-repeat,
                linear-gradient(135deg, #4f46e5, #06b6d4);
  }

  .panel {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 48px 32px;
    background: #fff;
  }

  .contenido {
    width: 100%;
    max-width: 400px;
    text-align: center;
    animation: aparecer .5s ease-out;
  }

  h1 {
    font-size: clamp(1.6rem, 3vw, 2.25rem);
    line-height: 1.2;
    letter-spacing: -.02em;
    margin-bottom: 12px;
  }

  .mensaje {
    color: #6b7280;
    line-height: 1.6;
    margin-bottom: 28px;
  }

  form {
    display: flex;
    flex-direction: column;
    gap: 14px;
    text-align: left;
  }

  label { font-size: .875rem; font-weight: 600; }

  input:not([type=submit]):not([type=checkbox]):not([type=radio]),
  select, textarea {
    width: 100%;
    padding: 13px 14px;
    font: inherit;
    border: 1px solid #d1d5db;
    border-radius: 10px;
    background: #fff;
    transition: border-color .2s, box-shadow .2s;
  }

  input:focus, select:focus, textarea:focus {
    outline: none;
    border-color: #4f46e5;
    box-shadow: 0 0 0 4px rgba(79, 70, 229, .15);
  }

  button, input[type=submit], .boton {
    display: inline-block;
    width: 100%;
    padding: 14px 20px;
    font: inherit;
    font-weight: 600;
    text-align: center;
    text-decoration: none;
    color: #fff;
    background: #4f46e5;
    border: 0;
    border-radius: 10px;
    cursor: pointer;
    transition: background .2s, transform .2s;
  }

  button:hover, input[type=submit]:hover, .boton:hover {
    background: #4338ca;
    transform: translateY(-1px);
  }

  button:focus-visible, .boton:focus-visible {
    outline: 3px solid #a5b4fc;
    outline-offset: 2px;
  }

  @keyframes aparecer {
    from { opacity: 0; transform: translateY(12px); }
    to   { opacity: 1; transform: none; }
  }

  @media (max-width: 768px) {
    .contenedor {
      grid-template-columns: 1fr;
      grid-template-rows: 35vh 1fr;
    }
    .panel {
      align-items: flex-start;
      padding: 32px 24px;
      margin-top: -24px;
      border-radius: 24px 24px 0 0;
      position: relative;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .contenido { animation: none; }
  }
</style>
</head>
<body>
  <main class="contenedor">
    <div class="imagen" aria-hidden="true"></div>
    <section class="panel">
      <div class="contenido">
        <h1>${titulo}</h1>
        <p class="mensaje">${mensaje}</p>
        ${boton}
      </div>
    </section>
  </main>
</body>
</html>`;