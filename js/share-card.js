import { formatDurationCompact } from './utils.js';

export function buildSummaryText({
  dateLabel,
  totalSeconds,
  doneCount,
  totalCount,
  points,
  streak,
  topCategories = []
}) {
  const catsLine = topCategories.length
    ? `\nCategorias: ${topCategories
        .slice(0, 3)
        .map((c) => `${c.label} (${formatDurationCompact(c.seconds)})`)
        .join(' · ')}`
    : '';

  return `Dayflow — ${dateLabel}\n⏱ ${formatDurationCompact(totalSeconds)} focadas · ✓ ${doneCount}/${totalCount} blocos · ★ ${points} pts · 🔥 ${streak}d streak${catsLine}`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function generateShareCardBlob({
  userName = 'Dayflow',
  dateLabel = 'Hoje',
  totalSeconds = 0,
  doneCount = 0,
  totalCount = 0,
  points = 0,
  streak = 0,
  topCategories = []
}) {
  const W = 900;
  const H = 1120;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#1e1b4b');
  bg.addColorStop(0.55, '#312e81');
  bg.addColorStop(1, '#0f172a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Decorative glow circles
  ctx.fillStyle = 'rgba(99, 102, 241, 0.22)';
  ctx.beginPath();
  ctx.arc(760, 160, 210, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
  ctx.beginPath();
  ctx.arc(140, 940, 200, 0, Math.PI * 2);
  ctx.fill();

  // Brand Header
  ctx.fillStyle = '#c7d2fe';
  ctx.font = '700 28px Inter, system-ui, sans-serif';
  ctx.fillText('DAYFLOW', 72, 92);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 24px Inter, system-ui, sans-serif';
  ctx.fillText(dateLabel.toUpperCase(), 72, 130);

  // User greeting
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 44px Inter, system-ui, sans-serif';
  ctx.fillText(`Resumo de ${userName.slice(0, 22)}`, 72, 208);

  // Main Focus Time Hero Card
  drawRoundedRect(ctx, 72, 250, W - 144, 220, 28);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#a5b4fc';
  ctx.font = '600 24px Inter, system-ui, sans-serif';
  ctx.fillText('TEMPO REAL FOCADO', 112, 310);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 84px Inter, system-ui, sans-serif';
  ctx.fillText(formatDurationCompact(totalSeconds), 112, 412);

  // 3 Stat Tiles (Points, Streak, Blocks)
  const tileY = 500;
  const tileH = 158;
  const gap = 22;
  const tileW = (W - 144 - gap * 2) / 3;
  const tiles = [
    { label: 'PONTOS', val: `★ ${points}`, color: '#818cf8' },
    { label: 'STREAK', val: `🔥 ${streak}d`, color: '#fbbf24' },
    { label: 'BLOCOS', val: `${doneCount}/${totalCount}`, color: '#34d399' }
  ];

  tiles.forEach((t, idx) => {
    const x = 72 + idx * (tileW + gap);
    drawRoundedRect(ctx, x, tileY, tileW, tileH, 22);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '600 20px Inter, system-ui, sans-serif';
    ctx.fillText(t.label, x + 24, tileY + 46);
    ctx.fillStyle = t.color;
    ctx.font = '800 44px Inter, system-ui, sans-serif';
    ctx.fillText(t.val, x + 24, tileY + 114);
  });

  // Top Categories Card
  drawRoundedRect(ctx, 72, 690, W - 144, 300, 26);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.fill();

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 22px Inter, system-ui, sans-serif';
  ctx.fillText('PRINCIPAIS CATEGORIAS', 110, 742);

  if (topCategories.length === 0) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 24px Inter, system-ui, sans-serif';
    ctx.fillText('Nenhum tempo registrado neste dia.', 110, 815);
  } else {
    const maxSec = Math.max(1, ...topCategories.map((c) => c.seconds));
    topCategories.slice(0, 4).forEach((cat, idx) => {
      const y = 785 + idx * 52;
      ctx.fillStyle = '#f8fafc';
      ctx.font = '600 22px Inter, system-ui, sans-serif';
      ctx.fillText(cat.label, 110, y);

      const valStr = formatDurationCompact(cat.seconds);
      ctx.fillStyle = '#cbd5e1';
      ctx.textAlign = 'right';
      ctx.fillText(valStr, W - 110, y);
      ctx.textAlign = 'left';

      const barW = W - 220;
      drawRoundedRect(ctx, 110, y + 12, barW, 12, 6);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fill();

      const fillW = Math.max(16, Math.round((cat.seconds / maxSec) * barW));
      drawRoundedRect(ctx, 110, y + 12, fillW, 12, 6);
      ctx.fillStyle = cat.color || '#6366f1';
      ctx.fill();
    });
  }

  // Footer
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 20px Inter, system-ui, sans-serif';
  ctx.fillText('dayflow · rotinas flexíveis e foco real', 72, 1055);

  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

export async function shareOrDownloadCard(params, onToast) {
  const blob = await generateShareCardBlob(params);
  if (!blob) throw new Error('Não foi possível gerar a imagem.');

  const fileName = `dayflow-resumo-${params.dateKey || 'dia'}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });
  const text = buildSummaryText(params);

  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        title: `Resumo Dayflow — ${params.dateLabel}`,
        text,
        files: [file]
      });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  if (onToast) onToast('Card PNG baixado! Pronto para compartilhar.');
}
