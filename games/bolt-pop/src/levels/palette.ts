import type { ScrewColor } from '../types';

export interface ColorPaletteEntry {
  id: ScrewColor;
  name: string;
  /** Screw metallic base */
  metalBase: string;
  metalLight: string;
  metalDark: string;
  metalRim: string;
  /** Frosted translucent acrylic plate colors */
  acrylicFillTop: string;
  acrylicFillBottom: string;
  acrylicBorder: string;
  acrylicHighlight: string;
  glow: string;
  /** Collector box lid & tray colors */
  boxMain: string;
  boxDark: string;
  boxLight: string;
}

export const SCREW_COLORS: ScrewColor[] = ['red', 'amber', 'cyan', 'purple', 'emerald', 'coral'];

export const PALETTE: Record<ScrewColor, ColorPaletteEntry> = {
  red: {
    id: 'red',
    name: '红宝石',
    metalBase: '#e63956',
    metalLight: '#ff8da1',
    metalDark: '#8b1128',
    metalRim: '#ffd0d8',
    acrylicFillTop: 'rgba(236, 56, 88, 0.56)',
    acrylicFillBottom: 'rgba(155, 22, 48, 0.46)',
    acrylicBorder: 'rgba(255, 165, 182, 0.78)',
    acrylicHighlight: 'rgba(255, 224, 230, 0.55)',
    glow: '#ff4d6d',
    boxMain: '#d92f4d',
    boxDark: '#7a1226',
    boxLight: '#ff7a92',
  },
  amber: {
    id: 'amber',
    name: '琥珀金',
    metalBase: '#f3a11a',
    metalLight: '#ffe082',
    metalDark: '#8f5200',
    metalRim: '#fff2c2',
    acrylicFillTop: 'rgba(248, 174, 42, 0.56)',
    acrylicFillBottom: 'rgba(176, 102, 10, 0.46)',
    acrylicBorder: 'rgba(255, 222, 140, 0.8)',
    acrylicHighlight: 'rgba(255, 244, 204, 0.56)',
    glow: '#ffb830',
    boxMain: '#e59412',
    boxDark: '#824b04',
    boxLight: '#ffd166',
  },
  cyan: {
    id: 'cyan',
    name: '冰川青',
    metalBase: '#18b8d9',
    metalLight: '#8cf0ff',
    metalDark: '#0a5e78',
    metalRim: '#d0f9ff',
    acrylicFillTop: 'rgba(34, 198, 232, 0.54)',
    acrylicFillBottom: 'rgba(14, 114, 148, 0.44)',
    acrylicBorder: 'rgba(156, 240, 255, 0.8)',
    acrylicHighlight: 'rgba(220, 250, 255, 0.56)',
    glow: '#38e4ff',
    boxMain: '#15a4c4',
    boxDark: '#095368',
    boxLight: '#7ceaff',
  },
  purple: {
    id: 'purple',
    name: '紫水晶',
    metalBase: '#9b5de5',
    metalLight: '#d8b4ff',
    metalDark: '#4f1e8f',
    metalRim: '#efdeff',
    acrylicFillTop: 'rgba(158, 96, 235, 0.56)',
    acrylicFillBottom: 'rgba(92, 40, 162, 0.46)',
    acrylicBorder: 'rgba(218, 182, 255, 0.78)',
    acrylicHighlight: 'rgba(242, 228, 255, 0.54)',
    glow: '#b47cff',
    boxMain: '#8848d6',
    boxDark: '#441a7a',
    boxLight: '#cfa6ff',
  },
  emerald: {
    id: 'emerald',
    name: '翡翠绿',
    metalBase: '#1ec486',
    metalLight: '#88f5c8',
    metalDark: '#0a6343',
    metalRim: '#d2ffec',
    acrylicFillTop: 'rgba(34, 204, 140, 0.54)',
    acrylicFillBottom: 'rgba(14, 118, 80, 0.44)',
    acrylicBorder: 'rgba(154, 245, 208, 0.78)',
    acrylicHighlight: 'rgba(222, 255, 242, 0.54)',
    glow: '#2ee59d',
    boxMain: '#17ad74',
    boxDark: '#09593b',
    boxLight: '#7af0be',
  },
  coral: {
    id: 'coral',
    name: '珊瑚橘',
    metalBase: '#f46a45',
    metalLight: '#ffb399',
    metalDark: '#8c2d14',
    metalRim: '#ffe0d4',
    acrylicFillTop: 'rgba(246, 114, 76, 0.56)',
    acrylicFillBottom: 'rgba(168, 56, 28, 0.46)',
    acrylicBorder: 'rgba(255, 192, 170, 0.78)',
    acrylicHighlight: 'rgba(255, 234, 224, 0.54)',
    glow: '#ff7b54',
    boxMain: '#e05b36',
    boxDark: '#7a2510',
    boxLight: '#ffa588',
  },
};

export const STEEL_STYLE = {
  fillTop: 'rgba(72, 84, 102, 0.76)',
  fillMid: 'rgba(46, 56, 70, 0.72)',
  fillBottom: 'rgba(28, 34, 44, 0.78)',
  border: 'rgba(205, 222, 244, 0.86)',
  highlight: 'rgba(235, 244, 255, 0.55)',
  hazardYellow: '#ffb703',
  hazardDark: '#1b1d22',
};
