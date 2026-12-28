import type { Texture } from "three";
import type { Prize } from "../../../shared/contract";
import { cash } from "../../game/money";
import { PARTNERS, partnerFor } from "../../partners";
import type { Studio } from "../kit/materials";

export const CARD_WIDTH = 1.74;
export const CARD_HEIGHT = CARD_WIDTH / 2;

const COLUMNS = 4;
const ROWS = Math.ceil(PARTNERS.length / COLUMNS);
const WIDTH = 512;
const HEIGHT = WIDTH / 2;
const sheets = new WeakMap<Studio, Texture>();

/** Atlas coordinates shared by the shell and the winner's card. */
export function cardUV(slot: number) {
  const index = PARTNERS.indexOf(partnerFor(slot));
  return { u: (index % COLUMNS) / COLUMNS, v: 1 - (1 + Math.floor(index / COLUMNS)) / ROWS, w: 1 / COLUMNS, h: 1 / ROWS };
}

type Brush = CanvasRenderingContext2D;

function gilding(ctx: Brush) {
  const foil = ctx.createLinearGradient(0, 32, 460, 248);
  for (const [stop, color] of [
    [0, "#f4b756"],
    [0.18, "#fff9cd"],
    [0.4, "#c98029"],
    [0.62, "#ffe397"],
    [0.71, "#fffacd"],
    [0.85, "#d89137"],
    [1, "#ffdb86"],
  ] as const)
    foil.addColorStop(stop, color);
  return foil;
}

/** Both sides share a rounded, foil-stamped edge. All coordinates are in half-resolution points. */
function stock(ctx: Brush, reverse: boolean) {
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  const rect = (inset: number) => {
    ctx.beginPath();
    ctx.roundRect(inset, inset, WIDTH - 2 * inset, HEIGHT - 2 * inset, Math.max(3, 34 - inset));
  };
  const foil = gilding(ctx);
  rect(4);
  ctx.fillStyle = foil;
  ctx.fill();
  rect(reverse ? 10 : 14);
  const enamel = ctx.createLinearGradient(0, 0, 65, HEIGHT);
  enamel.addColorStop(0, reverse ? "#244475" : "#173056");
  enamel.addColorStop(0.54, "#091a38");
  enamel.addColorStop(1, "#050e24");
  ctx.fillStyle = enamel;
  ctx.fill();
  ctx.save();
  ctx.clip();
  // Overlapping lathe-cut curves, visible when the card comes out of its shell.
  ctx.strokeStyle = "#8bdcff26";
  ctx.lineWidth = 0.65;
  for (const x of [-98, WIDTH + 98]) {
    for (let i = 0; i < 24; i++) {
      ctx.beginPath();
      ctx.ellipse(x, 128, 130 + i * 1.5, 242, (i - 12) * 0.043, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
  if (reverse) {
    rect(16);
    ctx.strokeStyle = foil;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.fillStyle = foil;
  for (const y of reverse ? [17, 239] : [213]) {
    ctx.beginPath();
    ctx.moveTo(246, y);
    ctx.lineTo(256, y - 6);
    ctx.lineTo(266, y);
    ctx.lineTo(256, y + 6);
    ctx.fill();
    for (const side of [-1, 1]) ctx.fillRect(256 + side * 16, y - 0.8, side * 52, 1.6);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
}

/** Only the winning capsule produces a card. The logo sits on top of this stock. */
export function sponsorStock(studio: Studio) {
  return studio.paint(WIDTH, HEIGHT, (ctx) => {
    stock(ctx, false);
    ctx.font = "bold 34px system-ui, sans-serif";
    ctx.fillStyle = "#ffe39c";
    ctx.fillText("Presented by", 256, 55);
  });
}

/** Transparent ink only. A missing or slow logo leaves its name in place. */
export function partnerSheet(studio: Studio) {
  const ready = sheets.get(studio);
  if (ready) return ready;
  let flush: number | undefined;
  let remaining = PARTNERS.length;
  const sheet = studio.paint(COLUMNS * WIDTH, ROWS * HEIGHT, (ctx) => {
    const scheduleUpload = () => {
      // Batch the 17 SVG arrivals into 1-2 GPU texture uploads instead of 17 full 2048x1280 uploads.
      if (remaining === 0) {
        clearTimeout(flush);
        flush = undefined;
        sheet.needsUpdate = true;
        return;
      }
      if (flush === undefined) {
        flush = window.setTimeout(() => {
          flush = undefined;
          sheet.needsUpdate = true;
        }, 40);
      }
    };
    PARTNERS.forEach(({ name, src }, index) => {
      const draw = (image?: HTMLImageElement) => {
        ctx.save();
        ctx.translate((index % COLUMNS) * WIDTH, Math.floor(index / COLUMNS) * HEIGHT);
        ctx.clearRect(0, 0, WIDTH, HEIGHT);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (image) {
          const scale = Math.min(476 / image.naturalWidth, 142 / image.naturalHeight);
          const w = scale * image.naturalWidth;
          const h = scale * image.naturalHeight;
          ctx.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
        } else {
          ctx.fillStyle = "#fff";
          ctx.font = "900 74px Nunito, sans-serif";
          ctx.fillText(name, 256, 128, 440);
        }
        ctx.restore();
      };
      draw();
      const logo = new Image();
      logo.fetchPriority = "low";
      logo.decoding = "async";
      logo.onload = () => {
        draw(logo);
        remaining--;
        scheduleUpload();
      };
      logo.onerror = () => {
        remaining--;
        scheduleUpload();
      };
      logo.src = src;
    });
  });
  sheets.set(studio, sheet);
  return sheet;
}

function title(ctx: Brush, name: string) {
  // Product names may have up to 100 characters. Try the largest readable setting first.
  for (let size = 51; size >= 15; size--) {
    ctx.font = `1000 ${size}px Nunito, system-ui, sans-serif`;
    const lines: string[] = [];
    let line = "";
    for (const word of name.match(/\S{1,24}/gu) ?? []) {
      const trial = line ? line + " " + word : word;
      if (line && ctx.measureText(trial).width > 444) {
        lines.push(line);
        line = word;
      } else line = trial;
    }
    lines.push(line);
    if (
      size > 15 &&
      ((size > 43 && lines.length > 1) || lines.length * size > 101 || lines.some((s) => ctx.measureText(s).width > 444))
    )
      continue;
    ctx.fillStyle = "#fff8e9";
    lines.forEach((s, i) => ctx.fillText(s, 256, 84 + (i - (lines.length - 1) / 2) * size, 444));
    return;
  }
}

/** Reused by every win, including consecutive prizes with the same shape. */
export function printPrize(texture: Texture, prize: Prize) {
  const canvas = texture.image as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;
  ctx.save();
  ctx.scale(canvas.width / WIDTH, canvas.height / HEIGHT);
  stock(ctx, true);
  title(ctx, prize.name.replace(/^Sample · /, ""));
  ctx.font = '400 88px "Lilita One", system-ui, sans-serif';
  const price = ctx.createLinearGradient(0, 140, 0, 221);
  price.addColorStop(0, "#fff8c1");
  price.addColorStop(0.55, "#ffdc75");
  price.addColorStop(1, "#ffa43f");
  ctx.fillStyle = price;
  ctx.fillText(cash(prize.cents), 256, 186, 428);
  ctx.restore();
  texture.needsUpdate = true;
}
