
const formatFecha = (f) =>
    f ? new Date(f).toLocaleDateString('es-GT', { timeZone: 'America/Guatemala' }) : '-';

const formatMonto = (m) =>
    `Q ${Number(m).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;


const isEmpty = (v) =>
    v === undefined || v === null || (typeof v === 'string' && v.trim() === '');



module.exports= {
    formatFecha,formatMonto,isEmpty
};