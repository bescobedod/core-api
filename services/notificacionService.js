const NOTIFICATIONS_URL = process.env.NOTIFICATIONS_URL; // e.g. http://localhost:3000/core

const enviarNotificacion = async ({ user, title, body, dataPayload = {} }) => {
  const response = await fetch(`${NOTIFICATIONS_URL}/notificar`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user, title, body, dataPayload }),
    signal: AbortSignal.timeout(5000),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Error al notificar (${response.status}): ${detail}`);
  }

  return response.json();
};

module.exports = { enviarNotificacion };