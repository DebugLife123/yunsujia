import type { SVGProps } from 'react';

/* oxlint-disable react/only-export-components */

const paths: Record<string, string> = {
  ArrowLeft: 'M19 12H5m7 7-7-7 7-7',
  ArrowRight: 'M5 12h14m-7-7 7 7-7 7',
  ArrowUp: 'M12 19V5m-7 7 7-7 7 7',
  ArrowUpRight: 'M7 17 17 7M7 7h10v10',
  Bookmark: 'M6 4h12v17l-6-4-6 4z',
  Check: 'm5 12 4 4L19 6',
  ChevronDown: 'm6 9 6 6 6-6',
  ChevronRight: 'm9 18 6-6-6-6',
  Columns2: 'M12 3v18M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
  Compass: 'm16.2 7.8-2.8 6.4-6.4 2.8 2.8-6.4z M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
  Download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m4-5 5 5 5-5m-5 5V3',
  Expand: 'M15 3h6v6m-7 1 7-7M9 21H3v-6m7-1-7 7M21 15v6h-6M3 9V3h6',
  FolderOpen: 'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 11h18l-2 7H5z',
  Heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8z',
  History: 'M3 12a9 9 0 1 0 2.6-6.4L3 8m0-5v5h5m4-1v5l4 2',
  House: 'm3 10 9-7 9 7M5 9v12h14V9m-9 12v-7h4v7',
  ImageIcon: 'M4 4h16v16H4zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm11.5 7-5-5-8 8',
  Layers: 'm12 3 9 5-9 5-9-5 9-5zm-9 9 9 5 9-5m-18 5 9 5 9-5',
  LayoutGrid: 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z',
  LayoutTemplate: 'M3 4h18v16H3zM3 9h18M9 9v11',
  MessageSquare: 'M21 11.5a8.5 8.5 0 0 1-9 8.5 9 9 0 0 1-4-.9L3 21l1.9-4.3A8.5 8.5 0 1 1 21 11.5z',
  Plus: 'M12 5v14m-7-7h14',
  RotateCw: 'M20 7v5h-5M4 17v-5h5m-4 5a8 8 0 0 0 13.7-3M6.3 10A8 8 0 0 1 20 7',
  Scaling: 'M21 3 3 21m15-18h3v3m-6 0h3v3m-6 0h3v3m-6 0h3v3m-6 0h3v3m-6 0h3v3',
  Search: 'm21 21-4.3-4.3M19 10.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0z',
  SlidersHorizontal: 'M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M2 14h4m4-6h4m4 8h4',
  Sparkles: 'm12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3zm7 12 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z',
  SquarePen: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4zM4 4h7',
  X: 'M18 6 6 18M6 6l12 12',
};

type StudioIconName = keyof typeof paths;
type IconProps = SVGProps<SVGSVGElement> & { name: StudioIconName; size?: number | string };

export function StudioIcon({ name, size = 24, width, height, ...props }: IconProps) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width={width ?? size} height={height ?? size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...props}><path d={paths[name]} /></svg>;
}

const icon = (name: StudioIconName) => (props: Omit<IconProps, 'name'>) => <StudioIcon name={name} {...props} />;

export const ArrowLeft = icon('ArrowLeft');
export const ArrowRight = icon('ArrowRight');
export const ArrowUp = icon('ArrowUp');
export const ArrowUpRight = icon('ArrowUpRight');
export const Bookmark = icon('Bookmark');
export const Check = icon('Check');
export const ChevronDown = icon('ChevronDown');
export const ChevronRight = icon('ChevronRight');
export const Columns2 = icon('Columns2');
export const Compass = icon('Compass');
export const Download = icon('Download');
export const Expand = icon('Expand');
export const FolderOpen = icon('FolderOpen');
export const Heart = icon('Heart');
export const History = icon('History');
export const House = icon('House');
export const ImageIcon = icon('ImageIcon');
export const Layers = icon('Layers');
export const LayoutGrid = icon('LayoutGrid');
export const LayoutTemplate = icon('LayoutTemplate');
export const MessageSquare = icon('MessageSquare');
export const Plus = icon('Plus');
export const RotateCw = icon('RotateCw');
export const Scaling = icon('Scaling');
export const Search = icon('Search');
export const SlidersHorizontal = icon('SlidersHorizontal');
export const Sparkles = icon('Sparkles');
export const SquarePen = icon('SquarePen');
export const X = icon('X');
