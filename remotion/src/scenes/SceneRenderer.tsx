import React from 'react';
import {ImageMotionScene} from './ImageMotionScene';
import {StatScene} from './StatScene';
import {StockScene} from './StockScene';
import {TextScene} from './TextScene';
import {ThreeScene} from './ThreeScene';
import type {SceneProps} from './types';

/** Maps visual.type to the scene component. */
export const SceneRenderer: React.FC<SceneProps> = (props) => {
  switch (props.seg.visual.type) {
    case 'stock_video':
      return <StockScene {...props} />;
    case 'stock_image':
    case 'ai_image':
      return <ImageMotionScene {...props} />;
    case 'three':
      return <ThreeScene {...props} />;
    case 'stat':
      return <StatScene {...props} />;
    case 'text':
    default:
      return <TextScene {...props} />;
  }
};
