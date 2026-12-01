// Dev composition: every sticker of assets/lottie/manifest.json on its badge in a grid, to curate the library by eye
// (npx remotion still src/index.ts StickerSheet out.png --public-dir=assets --frame=40 --props='{"files":[...]}').
import React from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {LottieStickers} from './lottieSticker';

export const SHEET_W = 1600, SHEET_H = 1600;
export const StickerSheet: React.FC<{files: string[]}> = ({files}) => {
  const f = useCurrentFrame(), cols = 10, cell = SHEET_W / cols;
  return (
    <AbsoluteFill style={{background: '#556'}}>
      <LottieStickers t={f / 30} fps={30} w={SHEET_W} h={SHEET_H} items={(files ?? []).map((file, i) => ({file, tag: '', at: 0, dur: 99, size: 0.085, x: ((i % cols) + 0.5) / cols, y: (Math.floor(i / cols) + 0.5) * cell / SHEET_H}))} />
      {(files ?? []).map((file, i) => <div key={i} style={{position: 'absolute', left: (i % cols) * cell, top: Math.floor(i / cols) * cell + cell * 0.88, width: cell, textAlign: 'center', color: '#fff', fontSize: 14, fontFamily: 'sans-serif'}}>{file.replace(/^lottie\/|\.json$/g, '')}</div>)}
    </AbsoluteFill>
  );
};
