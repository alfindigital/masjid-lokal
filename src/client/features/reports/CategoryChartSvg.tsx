import { t } from '../../ui/i18n';
import type { CategoryBreakdown, CategorySubtotal } from '../../../domain/report-modes';
import { formatRupiah } from '../../ui/format';
import { oneLine } from './csv';

interface CategoryChartSvgProps {
  breakdown: CategoryBreakdown;
  maxItemsPerKind?: number;
}

const CHART_WIDTH = 400;
const ROW_STEP = 38;
const HEADING_HEIGHT = 24;
const SECTION_GAP = 14;
const BAR_HEIGHT = 10;
const BAR_RADIUS = 5;

function shortLabel(text: string, maxChars = 26): string {
  const clean = oneLine(text.trim());
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 3)}...`;
}

interface ChartSection {
  title: string;
  items: CategorySubtotal[];
  barClass: string;
}

export function CategoryChartSvg({ breakdown, maxItemsPerKind = 6 }: CategoryChartSvgProps) {
  const incomeItems = breakdown.income.slice(0, maxItemsPerKind);
  const expenseItems = breakdown.expense.slice(0, maxItemsPerKind);

  if (incomeItems.length === 0 && expenseItems.length === 0) {
    return (
      <p className="muted"> {t("Belum ada transaksi masuk atau keluar untuk digambarkan pada grafik kategori.", "No income or expenses to chart.")} </p>
    );
  }

  const sections: ChartSection[] = [];
  if (incomeItems.length > 0) {
    sections.push({
      title: `Uang Masuk (${formatRupiah(breakdown.incomeTotal)})`,
      items: incomeItems,
      barClass: 'chart-bar-income',
    });
  }
  if (expenseItems.length > 0) {
    sections.push({
      title: `Uang Keluar (${formatRupiah(breakdown.expenseTotal)})`,
      items: expenseItems,
      barClass: 'chart-bar-expense',
    });
  }

  let cursorY = 8;
  const renderedSections: {
    title: string;
    headingY: number;
    barClass: string;
    rows: {
      item: CategorySubtotal;
      labelY: number;
      barY: number;
      barWidth: number;
    }[];
  }[] = [];

  sections.forEach((section, sectionIdx) => {
    if (sectionIdx > 0) {
      cursorY += SECTION_GAP;
    }
    const headingY = cursorY + 13;
    cursorY += HEADING_HEIGHT;

    const rows = section.items.map((item) => {
      const labelY = cursorY + 12;
      const barY = cursorY + 19;
      const pct = Math.max(0, Math.min(100, item.percent));
      const barWidth =
        item.total <= 0 ? 0 : Math.max(8, Math.round((pct / 100) * CHART_WIDTH));
      cursorY += ROW_STEP;
      return { item, labelY, barY, barWidth };
    });

    renderedSections.push({
      title: section.title,
      headingY,
      barClass: section.barClass,
      rows,
    });
  });

  const totalHeight = Math.max(60, cursorY + 4);

  return (
    <div className="category-chart-wrap">
      <svg
        className="category-chart-svg"
        viewBox={`0 0 ${String(CHART_WIDTH)} ${String(totalHeight)}`}
        role="img"
        aria-label={t("Grafik proporsi pemasukan dan pengeluaran per kategori", "Share of income and expenses by category")}
      >
        <title>{t("Grafik Kas Per Kategori", "Cash by category")}</title>
        {renderedSections.map((section) => (
          <g key={section.title}>
            <text x={0} y={section.headingY} className="chart-section-label">
              {section.title}
            </text>
            {section.rows.map((row) => (
              <g key={`${row.item.kind}:${row.item.categoryId}`}>
                <text x={0} y={row.labelY} className="chart-cat-name">
                  {shortLabel(row.item.categoryName)}
                </text>
                <text x={CHART_WIDTH} y={row.labelY} textAnchor="end" className="chart-cat-value">
                  {`${formatRupiah(row.item.total)} (${String(row.item.percent)}%)`}
                </text>
                <rect
                  x={0}
                  y={row.barY}
                  width={CHART_WIDTH}
                  height={BAR_HEIGHT}
                  rx={BAR_RADIUS}
                  className="chart-track"
                />
                {row.barWidth > 0 ? (
                  <rect
                    x={0}
                    y={row.barY}
                    width={row.barWidth}
                    height={BAR_HEIGHT}
                    rx={BAR_RADIUS}
                    className={section.barClass}
                  />
                ) : null}
              </g>
            ))}
          </g>
        ))}
      </svg>
    </div>
  );
}
