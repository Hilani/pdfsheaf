export function harden(input: Uint8Array): { bytes: Uint8Array<ArrayBuffer>; loops: number; replaced: { grow: number; copy: number; fill: number } };
