// Remotion Element "Text Marker" (https://www.remotion.dev/elements/text/text-marker/), copied per the Elements manual install
// (Remotion licence). Adapted for kinetic emphasis words: our display font instead of the Google font, the word and colour as props,
// progress driven by the caller's clock (seconds since the word lands) instead of the sequence frame.
import {Highlight} from '@remotion/rough-notation';
import React from 'react';
import {Easing, interpolate} from 'remotion';

const draw = Easing.spring({damping: 200, mass: 1, stiffness: 100, allowTail: true, durationRestThreshold: 0.02, overshootClamping: false});

/** One word on a hand-drawn highlighter stroke. `t` = seconds since the word lands (the stroke draws over ~0.8 s). */
export const MarkerWord: React.FC<{text: string; t: number; fontSize: number; fontFamily: string; color?: string; ink?: string}> = ({text, t, fontSize, fontFamily, color = 'rgba(255, 236, 79, 0.9)', ink = '#171717'}) => (
	<span style={{fontFamily, fontSize, lineHeight: 1.1, color: ink, display: 'inline-block'}}>
		<Highlight
			name="Highlight annotation"
			progress={interpolate(t * 30, [0, 25], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: [draw]})}
			color={color}
			maxRandomnessOffset={10}
			roughness={2.3}
			padding={{left: 20, right: 20}}
			bowing={0}
		>
			{text}
		</Highlight>
	</span>
);
