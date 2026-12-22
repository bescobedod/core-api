
const TOKEN_URL = process.env.TOKEN_URL;
const MARGEN_SEGUNDOS = 60;

let token = null;
let expiraEn = 0;        
let pendiente = null;    

async function pedirToken() {
  
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },    
     body: new URLSearchParams({
      client_id: process.env.CLIENT_ID,
      client_secret: process.env.CLIENT_SECRET,
      grant_type: "client_credentials",
      scope: "https://graph.microsoft.com/.default"
    }),
  });
  if (!res.ok) throw new Error(`Error al obtener token: ${res.status}`);

  const data = await res.json(); 
  console.log(data)
  token = data.access_token;
  expiraEn = Date.now() + (data.expires_in - MARGEN_SEGUNDOS) * 1000;
  return token;
}

async function getToken() {
  if (token && Date.now() < expiraEn) return token;

  if (!pendiente) {
    console.log("Piediendo nuevo token")
    pendiente = pedirToken().finally(() => { pendiente = null; });
  }
  return pendiente;
}

function invalidarToken() {
  token = null;
  expiraEn = 0;
}


async function llamarApi(url, opciones = {}, reintentar = true) {
  const t = await getToken();
  const res = await fetch(url, {
    ...opciones,
    headers: { ...opciones.headers, Authorization: `Bearer ${t}` },
  });

  if (res.status === 401 && reintentar) {
    invalidarToken();
    return llamarApi(url, opciones, false);
  }
  return res;
}

module.exports = { llamarApi };