/**
 * BR Code do Pix (padrão EMV QRCPS-MPM do Banco Central).
 * Gera o "copia e cola" que qualquer app de banco lê. Ver Manual de Padrões para Iniciação do Pix.
 */
function campo(id: string, valor: string): string {
  return `${id}${String(valor.length).padStart(2, '0')}${valor}`;
}

function normalizar(texto: string, max: number): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 .,-]/g, '')
    .toUpperCase()
    .trim()
    .slice(0, max);
}

export function crc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function gerarBrCode(p: { chave: string; nome: string; cidade: string; valorCentavos?: number; txid?: string; descricao?: string; unicoUso?: boolean }): string {
  const conta = campo('00', 'br.gov.bcb.pix') + campo('01', p.chave) + (p.descricao ? campo('02', normalizar(p.descricao, 40)) : '');
  const txid = (p.txid ?? '***').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const semCrc =
    campo('00', '01') +
    (p.unicoUso ? campo('01', '12') : '') +
    campo('26', conta) +
    campo('52', '0000') +
    campo('53', '986') +
    (p.valorCentavos ? campo('54', (p.valorCentavos / 100).toFixed(2)) : '') +
    campo('58', 'BR') +
    campo('59', normalizar(p.nome, 25) || 'RECEBEDOR') +
    campo('60', normalizar(p.cidade, 15) || 'BRASIL') +
    campo('62', campo('05', txid)) +
    '6304';
  return semCrc + crc16(semCrc);
}
