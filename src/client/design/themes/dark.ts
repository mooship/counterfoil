import type { Theme } from '../tokens.css.ts';
import { light } from './light.ts';

export const dark: Theme = {
  ...light,
  color: {
    ...light.color,
    // The same six hues as by day, a little deeper and greyer so that they do not glare at night.
    category1: '#E2A2AF',
    category2: '#93C3A5',
    category3: '#92B7D6',
    category4: '#DDB45C',
    category5: '#EA9F83',
    category6: '#BAABDB',
    bg: '#0E1513',
    surface: '#18211E',
    ink: '#E9F0ED',
    muted: '#A3B3AD',
    line: '#6B7C76',
    divider: '#2F3C37',
    accent: '#8FB0FF',
    onAccent: '#0E1513',
    danger: '#FF9A90',
    onDanger: '#0E1513',
    scrim: 'rgb(0 0 0 / 0.64)',
  },
  shadow: { raised: '0 -4px 32px rgb(0 0 0 / 0.56)' },
};
