import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ICON_SIZES = [16, 48, 128];

/**
 * Предвычисленная таблица CRC32 (IEEE 802.3) для чанков PNG.
 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const lengthBytes = Buffer.alloc(4);
  lengthBytes.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBytes = Buffer.alloc(4);
  crcBytes.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lengthBytes, typeBytes, data, crcBytes]);
}

/**
 * Рисует минималистичную иконку OpenStream Scope (тёмный скруглённый квадрат
 * с прицелом-кольцом и точкой фокуса) в буфер RGBA.
 */
function renderScopeIconRgba(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const cornerRadius = size * 0.22;
  const half = size / 2;
  const ringOuter = size * 0.34;
  const ringInner = size * 0.23;
  const dotRadius = Math.max(1.2, size * 0.09);
  const crossHalfThickness = Math.max(0.6, size * 0.04);
  const crossOuter = size * 0.42;

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // Тип фильтра PNG: None

    for (let x = 0; x < size; x += 1) {
      const offset = rowStart + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      // Проверка попадания в скруглённый квадрат
      const qx = Math.abs(dx) - (half - cornerRadius);
      const qy = Math.abs(dy) - (half - cornerRadius);
      const insideRoundedRect =
        qx <= 0 || qy <= 0 || Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) <= cornerRadius;

      if (!insideRoundedRect) {
        raw[offset] = 0;
        raw[offset + 1] = 0;
        raw[offset + 2] = 0;
        raw[offset + 3] = 0;
        continue;
      }

      // Базовый градиент фона (глубокий графитово-синий)
      const t = (x + y) / (2 * size);
      let r = Math.round(15 + t * 14);
      let g = Math.round(23 + t * 18);
      let b = Math.round(42 + t * 28);
      const a = 255;

      // Кольцо прицела (индиго-голубой акцент)
      const isRing = dist >= ringInner && dist <= ringOuter;
      // Перекрестие прицела
      const isCrosshair =
        dist >= ringInner &&
        dist <= crossOuter &&
        (Math.abs(dx) <= crossHalfThickness || Math.abs(dy) <= crossHalfThickness);
      // Центральная точка фокуса
      const isDot = dist <= dotRadius;

      if (isRing || isCrosshair) {
        r = 56;
        g = 189;
        b = 248;
      }
      if (isDot) {
        r = 129;
        g = 140;
        b = 248;
      }

      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
    }
  }

  return raw;
}

function encodePng(size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // Глубина цвета: 8 бит на канал
  ihdr[9] = 6; // Тип цвета: RGBA
  ihdr[10] = 0; // Сжатие: deflate
  ihdr[11] = 0; // Фильтрация: адаптивная
  ihdr[12] = 0; // Чересстрочность: нет

  const rawRgba = renderScopeIconRgba(size);
  const compressed = deflateSync(rawRgba, { level: 9 });

  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function parseOutArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out' && argv[i + 1]) {
      return argv[i + 1];
    }
  }
  return null;
}

function main() {
  const outArg = parseOutArg(process.argv.slice(2));
  if (!outArg) {
    console.error('Использование: node scripts/generate-icons.mjs --out <dir>');
    process.exit(1);
  }

  const outDir = resolve(outArg);
  mkdirSync(outDir, { recursive: true });

  for (const size of ICON_SIZES) {
    const pngBuffer = encodePng(size);
    const filePath = join(outDir, `icon-${size}.png`);
    writeFileSync(filePath, pngBuffer);
  }
}

main();
