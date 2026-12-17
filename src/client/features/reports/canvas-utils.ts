export const CANVAS_FONT_STACK = 'system-ui, -apple-system, "Segoe UI", sans-serif';

export const CANVAS_PALETTE = {
  background: '#F6F5F3',
  surface: '#FFFFFF',
  surfaceSubtle: '#F1F0EC',
  border: '#E8E6E2',
  primary: '#145A45',
  primarySoft: '#E4F2EC',
  onPrimary: '#FFFFFF',
  text: '#1C1C1A',
  mutedText: '#595854',
  danger: '#B42318',
  dangerSoft: '#FEF1F0',
} as const;

export function fillRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  stroke?: string,
  lineWidth = 2,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke !== undefined) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

export function truncateCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const suffix = '...';
  let end = text.length;
  while (end > 0 && ctx.measureText(`${text.slice(0, end)}${suffix}`).width > maxWidth) {
    end -= 1;
  }
  return end > 0 ? `${text.slice(0, end)}${suffix}` : suffix;
}

export function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current === '' ? word : `${current} ${word}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (current === '') {
      lines.push(truncateCanvasText(ctx, word, maxWidth));
      current = '';
      if (lines.length === maxLines) break;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines) {
        const lastIndex = lines.length - 1;
        const prev = lines[lastIndex] ?? '';
        lines[lastIndex] = truncateCanvasText(ctx, `${prev} ${word}`, maxWidth);
        current = '';
        break;
      }
    }
  }

  if (current !== '' && lines.length < maxLines) {
    lines.push(truncateCanvasText(ctx, current, maxWidth));
  }

  return lines;
}

export function downloadPngBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

export function canvasToPngBlob(canvas: HTMLCanvasElement, failureMessage: string): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error(failureMessage));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}
