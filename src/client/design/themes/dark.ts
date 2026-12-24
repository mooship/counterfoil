import type { Theme } from '../tokens.css.ts';
import { light } from './light.ts';

export const dark: Theme = {
  ...light,
  color: {
    ...light.color,
    bg: '#0E1513',
    surface: '#18211E',
    ink: '#E9F0ED',
    muted: '#A3B3AD',
    line: '#6B7C76',
    accent: '#8FB0FF',
    onAccent: '#0E1513',
    danger: '#FF9A90',
    onDanger: '#0E1513',
    scrim: 'rgb(0 0 0 / 0.64)',
  },
  shadow: { raised: '0 -4px 32px rgb(0 0 0 / 0.56)' },
};
