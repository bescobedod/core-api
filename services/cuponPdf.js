import { readFile } from "node:fs/promises";
import path from "node:path";
import { jsPDF } from "jspdf";
import QRCode from "qrcode";

// Copy logo-pinulito.png into this folder in the backend project
const LOGO_PATH = path.join(process.cwd(), "assets", "logo-pinulito.png");

// UTC avoids dates shifting one day
const fecha = (f) =>
  new Date(f).toLocaleDateString("es-GT", { timeZone: "UTC" });

const nombre = (u) =>
  [u?.first_name, u?.second_name, u?.first_last_name, u?.second_last_name]
    .filter(Boolean)
    .join(" ");

    let logoCache;

async function obtenerLogo() {
  if (!logoCache) {
    const LOGO = `${process.env.AWS_S3}cupones/logo-original.jpg` ;
    const res = await fetch(LOGO);
    if (!res.ok) throw new Error(`No se pudo descargar el logo: ${res.status}`);
    const base64 = Buffer.from(await res.arrayBuffer()).toString("base64");
    logoCache = `data:image/png;base64,${base64}`;
  }
  return logoCache;
}

export async function generarCuponPdf(cupon) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: [100, 110] });

  // Border
  doc.setDrawColor(150, 150, 150);
  doc.rect(2, 2, 96, 106);

  // Logo
  
  doc.addImage(await obtenerLogo(), "PNG", 4, 9, 24, 24)

  // Header
  doc.setTextColor(0, 0, 0);
  doc.setFont("times", "bold");
  doc.setFontSize(11);
  doc.text("CORPORACION R.M. S.A.", 96, 10, { align: "right" });
  doc.text(`Serie: ${cupon.serie}`, 50, 17);
  doc.text(`Numero: ${cupon.numero}`, 50, 22);
  doc.text(`Verificador: ${cupon.verificador}`, 50, 27);

  // Amount
  doc.setFontSize(17);
  doc.text("MONTO:", 36, 49, { align: "center" });
  doc.text(`Q. ${cupon.monto}`, 36, 57, { align: "center" });

  // QR (same string as the frontend)
  const qr = await QRCode.toDataURL(
    `{no:${cupon.numero}, key:"${cupon.verificador}, tipo:${cupon.tipo}}`
  );
  doc.addImage(qr, "PNG", 66, 42, 17, 17);

  // Beneficiary
  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.text("VALE A:", 4, 65);

  if (cupon.tipo === "EXTERNO" || cupon.tipo === "DONACION") {
    doc.text(`${cupon.documento} - ${cupon.portador}`, 30, 65);
  }
  if (cupon.tipo === "INTERNO") {
    doc.text(`${cupon.usuarioS?.codigo_user}: ${nombre(cupon.usuarioS)}`, 30, 65);
  }
  doc.line(30, 66, 97, 66);

  // Description
  doc.text("POR LO", 4, 72);
  doc.text("SIGUIENTE:", 4, 78);
  doc.rect(31, 68, 18, 9);
  doc.rect(50, 68, 47, 9);
  doc.text(`${cupon.motivo}`, 51, 72);

  // Restrictions
  doc.setFont("times", "bold");
  doc.text("PUEDE SER CANJEABLE UNICAMENTE POR LAS", 50, 84, { align: "center" });
  doc.text("PERSONAS INDICADAS EN ESTE VALE", 50, 91, { align: "center" });

  // Validity
  doc.text("VIGENCIA:", 4, 97);
  doc.setFont("times", "normal");
  doc.text(
    `Del ${fecha(cupon.fecha_inicio)} al ${fecha(cupon.fecha_vencimiento)}`,
    52,
    97,
    { align: "center" }
  );

  // Authorization
  doc.text(`Autorizado por: ${nombre(cupon.usuarioA)}`, 50, 105, { align: "center" });

  return Buffer.from(doc.output("arraybuffer"));
}