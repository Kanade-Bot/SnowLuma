import { createHash } from 'node:crypto';

/**
 * A deterministic 5×5 mirrored identicon per QQ number. Mock accounts have no
 * real avatar; this keeps the chat readable without contacting QQ's CDN.
 */
export function identiconSvg(seed: number, size = 128): string {
    const digest = createHash('sha1').update(`snowluma-mock:${seed}`).digest();
    const hue = digest.readUInt16BE(0) % 360;
    const saturation = 48 + (digest[2] % 24);
    const lightness = 42 + (digest[3] % 18);
    const color = `hsl(${hue} ${saturation}% ${lightness}%)`;
    const cell = size / 7;
    let rects = '';

    for (let column = 0; column < 3; column += 1) {
        for (let row = 0; row < 5; row += 1) {
            const bit = (digest[4 + column] >> row) & 1;

            if (!bit) {
                continue;
            }

            const x = (column + 1) * cell;
            const mirroredX = (5 - column) * cell;
            const y = (row + 1) * cell;
            rects += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}"/>`;
            rects +=
                column < 2
                    ? `<rect x="${mirroredX}" y="${y}" width="${cell}" height="${cell}"/>`
                    : '';
        }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><rect width="${size}" height="${size}" fill="hsl(${hue} 28% 94%)"/><g fill="${color}">${rects}</g></svg>`;
}
