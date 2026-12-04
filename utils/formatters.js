
export const formatFecha = (f) =>
    f ? new Date(f).toLocaleDateString('es-GT', { timeZone: 'America/Guatemala' }) : '-';

export const formatMonto = (m) =>
    `Q ${Number(m).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;


export const isEmpty = (v) =>
    v === undefined || v === null || (typeof v === 'string' && v.trim() === '');