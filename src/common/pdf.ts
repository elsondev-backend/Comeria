import PDFDocument from 'pdfkit';
import { formatarMoeda } from './datas';

export interface DocumentoPdf {
  titulo: string;
  empresa: { nome: string; cpfCnpj?: string | null; telefone?: string | null; email?: string | null };
  cliente?: { nome: string; cpfCnpj?: string | null; telefone?: string | null; email?: string | null } | null;
  linhas?: [string, string][];
  itens: { descricao: string; quantidade: number | string; precoUnitario: number; desconto: number; total: number }[];
  subtotal: number;
  desconto: number;
  total: number;
  observacoes?: string | null;
  rodape?: string;
}

/** Gera um PDF simples (orçamento, OS, recibo, DANFE de homologação). */
export function gerarPdf(d: DocumentoPdf): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const partes: Buffer[] = [];
    doc.on('data', (b: Buffer) => partes.push(b));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    doc.fontSize(16).font('Helvetica-Bold').text(d.empresa.nome);
    doc.fontSize(9).font('Helvetica').text([d.empresa.cpfCnpj, d.empresa.telefone, d.empresa.email].filter(Boolean).join('  ·  '));
    doc.moveDown();
    doc.fontSize(14).font('Helvetica-Bold').text(d.titulo);
    doc.moveDown(0.5);
    doc.fontSize(10).font('Helvetica');
    if (d.cliente) doc.text(`Cliente: ${d.cliente.nome}${d.cliente.cpfCnpj ? `  ·  ${d.cliente.cpfCnpj}` : ''}`);
    for (const [k, v] of d.linhas ?? []) doc.text(`${k}: ${v}`);
    doc.moveDown();

    const col = { desc: 40, qtd: 300, unit: 350, desc2: 430, total: 495 };
    const cab = doc.y;
    doc.font('Helvetica-Bold').fontSize(9);
    doc.text('Descrição', col.desc, cab);
    doc.text('Qtd', col.qtd, cab);
    doc.text('Unitário', col.unit, cab);
    doc.text('Desconto', col.desc2, cab);
    doc.text('Total', col.total, cab);
    doc.moveTo(40, doc.y + 2).lineTo(555, doc.y + 2).stroke();
    doc.font('Helvetica');
    for (const i of d.itens) {
      const y = doc.y + 6;
      doc.text(i.descricao, col.desc, y, { width: 250 });
      const fim = doc.y;
      doc.text(String(i.quantidade), col.qtd, y);
      doc.text(formatarMoeda(i.precoUnitario), col.unit, y);
      doc.text(i.desconto ? formatarMoeda(i.desconto) : '-', col.desc2, y);
      doc.text(formatarMoeda(i.total), col.total, y);
      doc.y = Math.max(fim, doc.y);
    }
    doc.moveDown();
    doc.moveTo(40, doc.y).lineTo(555, doc.y).stroke();
    doc.moveDown(0.5);
    doc.fontSize(10).text(`Subtotal: ${formatarMoeda(d.subtotal)}`, 40, doc.y, { align: 'right' });
    if (d.desconto) doc.text(`Desconto: ${formatarMoeda(d.desconto)}`, { align: 'right' });
    doc.font('Helvetica-Bold').fontSize(12).text(`Total: ${formatarMoeda(d.total)}`, { align: 'right' });
    doc.font('Helvetica').fontSize(10);
    if (d.observacoes) {
      doc.moveDown();
      doc.text(`Observações: ${d.observacoes}`, 40);
    }
    if (d.rodape) {
      doc.moveDown(2);
      doc.fontSize(8).fillColor('#666').text(d.rodape, 40, doc.y, { align: 'center' });
    }
    doc.end();
  });
}
