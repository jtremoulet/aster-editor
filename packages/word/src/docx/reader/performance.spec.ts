import { beforeAll, describe, expect } from 'vitest';
import { itPerf, withinBudget } from '../../../../../testing/perf.js';
import { loadDocx, type DocxModule } from '../../export/docx-module.js';
import { importDocx } from '../import-docx.js';

/**
 * Test de charge du lecteur stylé (L45) : un document de 100 pages généré en mémoire par
 * la lib `docx` (≈ 2 500 paragraphes avec marques et 50 tableaux de 5 lignes) doit
 * s'importer en `fidelity: 'styled'` dans son budget de temps en jsdom. La génération et
 * l'empaquetage ne sont pas chronométrés, seul `importDocx` l'est.
 */

/** Pages du document : 25 paragraphes par page, un tableau toutes les deux pages. */
const PAGES = 100;
const PARAGRAPHS_PER_PAGE = 25;
const TABLES = PAGES / 2;
/**
 * Budget : 10 s. Mesuré ≈ 750 ms isolé en jsdom (L45a), mais 2,5 à 4 s dans la suite
 * complète, où les autres fichiers de test occupent tous les cœurs : `withinBudget` garde
 * le meilleur de trois imports, ce qui filtre un pic de charge sans masquer une régression
 * quadratique (2 500 paragraphes : elle multiplierait la durée par cent, pas par quatre).
 */
const MAX_IMPORT_MS = 10_000;

function buildDocument(docx: DocxModule): InstanceType<DocxModule['Document']> {
  const { Document, HeadingLevel, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } =
    docx;
  const cell = (text: string, bold = false): InstanceType<DocxModule['TableCell']> =>
    new TableCell({ children: [new Paragraph({ children: [new TextRun({ text, bold })] })] });
  const children: Array<InstanceType<DocxModule['Paragraph']> | InstanceType<DocxModule['Table']>> =
    [];
  let paragraphs = 0;
  for (let page = 1; page <= PAGES; page += 1) {
    children.push(new Paragraph({ text: `Page ${String(page)}`, heading: HeadingLevel.HEADING_2 }));
    paragraphs += 1;
    for (let i = 1; i < PARAGRAPHS_PER_PAGE; i += 1) {
      children.push(
        new Paragraph({
          ...(i % 7 === 0 ? { alignment: docx.AlignmentType.JUSTIFIED } : {}),
          children: [
            new TextRun(`Paragraphe ${String(page)}.${String(i)} : `),
            new TextRun({ text: 'lorem ipsum', bold: i % 3 === 0 }),
            new TextRun({ text: ' dolor sit amet', italics: i % 5 === 0 }),
            new TextRun({
              text: ', consectetur adipiscing elit, sed do eiusmod tempor incididunt.',
              ...(i % 4 === 0 ? { color: 'C00000', size: 20 } : {}),
            }),
          ],
        }),
      );
      paragraphs += 1;
    }
    if (page % 2 === 0) {
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              tableHeader: true,
              children: [
                cell('Id', true),
                cell('Nom', true),
                cell('Valeur', true),
                cell('Statut', true),
              ],
            }),
            ...[1, 2, 3, 4].map(
              (r) =>
                new TableRow({
                  children: [
                    cell(String(page * 10 + r)),
                    cell(`Ligne ${String(r)}`),
                    cell(String(r * 10)),
                    cell(r % 2 ? 'OK' : 'KO'),
                  ],
                }),
            ),
          ],
        }),
      );
    }
  }
  expect(paragraphs).toBe(PAGES * PARAGRAPHS_PER_PAGE);
  return new Document({ sections: [{ children }] });
}

describe('lecteur stylé : performance', () => {
  let buffer: ArrayBuffer;

  beforeAll(async () => {
    const docx = await loadDocx();
    buffer = await docx.Packer.toArrayBuffer(buildDocument(docx));
  }, 60_000);

  itPerf(
    `importe 100 pages (${String(PAGES * PARAGRAPHS_PER_PAGE)} paragraphes, ${String(TABLES)} tableaux) dans son budget`,
    async () => {
      const result = await withinBudget(
        MAX_IMPORT_MS,
        () => importDocx(buffer, { fidelity: 'styled' }),
        { label: 'import stylé de 100 pages' },
      );
      expect((result.html.match(/<table/g) ?? []).length).toBe(TABLES);
      expect((result.html.match(/<h2/g) ?? []).length).toBe(PAGES);
      expect((result.html.match(/<p[ >]/g) ?? []).length).toBeGreaterThanOrEqual(
        PAGES * (PARAGRAPHS_PER_PAGE - 1),
      );
      expect(result.warnings.filter((w) => w.code !== 'object-lost')).toEqual([]);
    },
    90_000,
  );
});
