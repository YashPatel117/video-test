import React from 'react';
import type {Stage, StageState} from './api';

/** Small prop each robot holds / stands next to (drawn in robot-local coords, feet at 0,0). */
const Prop: React.FC<{stage: Stage}> = ({stage}) => {
  switch (stage) {
    case 'topic': // magnifying glass
      return (
        <g transform="translate(22,-52)">
          <circle r="8" fill="none" stroke="#e6dccb" strokeWidth="3" />
          <line x1="6" y1="6" x2="13" y2="13" stroke="#e6dccb" strokeWidth="3.5" strokeLinecap="round" />
        </g>
      );
    case 'research': // open book
      return (
        <g transform="translate(14,-34)">
          <path d="M0 2 Q8 -2 15 2 V20 Q8 16 0 20 Z" fill="#f4f1ea" stroke="#0b1020" />
          <path d="M15 2 Q22 -2 30 2 V20 Q22 16 15 20 Z" fill="#e6dccb" stroke="#0b1020" />
          {[6, 10, 14].map((y) => (
            <line key={y} x1="3" y1={y} x2="12" y2={y - 1} stroke="#8d97b8" strokeWidth="1" />
          ))}
        </g>
      );
    case 'plan': // paper stack
      return (
        <g transform="translate(18,-30)">
          <rect x="0" y="0" width="18" height="22" fill="#e6dccb" stroke="#0b1020" transform="rotate(-8)" />
          <rect x="2" y="-2" width="18" height="22" fill="#f4f1ea" stroke="#0b1020" />
          {[4, 8, 12, 16].map((y) => (
            <line key={y} x1="5" y1={y} x2="17" y2={y} stroke="#8d97b8" strokeWidth="1" />
          ))}
        </g>
      );
    case 'assets': // photo frames
      return (
        <g transform="translate(18,-40)">
          <rect width="20" height="14" fill="#1b2140" stroke="#e6dccb" strokeWidth="2" />
          <path d="M2 12 L8 6 L12 10 L15 7 L18 12 Z" fill="#5eead4" />
          <rect x="6" y="10" width="20" height="14" fill="#1b2140" stroke="#e6dccb" strokeWidth="2" />
        </g>
      );
    case 'voice': // microphone
      return (
        <g transform="translate(24,-10)">
          <line x1="0" y1="0" x2="0" y2="-34" stroke="#c9bca6" strokeWidth="2" />
          <rect x="-5" y="-48" width="10" height="16" rx="5" fill="#e6dccb" stroke="#0b1020" />
        </g>
      );
    case 'captions':
      return (
        <g transform="translate(16,-44)">
          <rect width="26" height="12" rx="2" fill="#f4f1ea" stroke="#0b1020" />
          <text x="13" y="9" fontSize="8" textAnchor="middle" fill="#0b1020" fontWeight="700">
            CC
          </text>
        </g>
      );
    case 'music':
      return (
        <g transform="translate(20,-58)" fill="#e6dccb">
          <circle cx="0" cy="12" r="4" />
          <circle cx="12" cy="9" r="4" />
          <path d="M3 12 V-2 L15 -5 V9" stroke="#e6dccb" strokeWidth="2.5" fill="none" />
        </g>
      );
    case 'render': // desk monitor
      return (
        <g transform="translate(16,-36)">
          <rect width="30" height="20" rx="2" fill="#1b2140" stroke="#e6dccb" strokeWidth="2" />
          <path d="M8 6 L8 14 L16 10 Z" fill="#5eead4" />
          <line x1="15" y1="20" x2="15" y2="28" stroke="#c9bca6" strokeWidth="3" />
        </g>
      );
    case 'qa': // clipboard
      return (
        <g transform="translate(18,-42)">
          <rect width="18" height="24" rx="2" fill="#e6dccb" stroke="#0b1020" />
          <path d="M4 9 l3 3 l6 -7" stroke="#16a34a" strokeWidth="2.5" fill="none" />
          <path d="M4 18 l3 3 l6 -7" stroke="#16a34a" strokeWidth="2.5" fill="none" />
        </g>
      );
    case 'learn': // chart
      return (
        <g transform="translate(16,-46)">
          <rect width="26" height="20" rx="2" fill="#1b2140" stroke="#e6dccb" strokeWidth="2" />
          <path d="M3 16 L9 10 L14 13 L22 4" stroke="#5eead4" strokeWidth="2.2" fill="none" />
          <circle cx="22" cy="4" r="2" fill="#5eead4" />
        </g>
      );
    case 'upload': // up arrow / rocket
      return (
        <g transform="translate(24,-50)">
          <path d="M0 -10 L9 2 H4 V14 H-4 V2 H-9 Z" fill="#5eead4" stroke="#0b1020" />
        </g>
      );
  }
};

/** Front-facing line-art robot. Feet at (0,0). */
export const Robot: React.FC<{stage: Stage; state: StageState}> = ({stage, state}) => (
  <g className={`robot ${state}`}>
    <ellipse className="shadow" cx="0" cy="0" rx="20" ry="6" />
    <g className="robot-body">
      {/* legs */}
      <line className="limb" x1="-7" y1="-4" x2="-7" y2="-18" />
      <line className="limb" x1="7" y1="-4" x2="7" y2="-18" />
      {/* torso */}
      <rect className="torso" x="-15" y="-46" width="30" height="30" rx="7" />
      <rect className="chest" x="-7" y="-38" width="14" height="9" rx="2" />
      {/* arms */}
      <line className="limb" x1="-15" y1="-40" x2="-21" y2="-24" />
      <g className="arm-r">
        <line className="limb" x1="15" y1="-40" x2="22" y2="-26" />
      </g>
      {/* head */}
      <line className="antenna" x1="0" y1="-72" x2="0" y2="-80" />
      <circle className="bulb" cx="0" cy="-82" r="3.2" />
      <rect className="head" x="-19" y="-73" width="38" height="26" rx="9" />
      <rect className="visor" x="-14" y="-67" width="28" height="13" rx="6" />
      <ellipse className="eye" cx="-6" cy="-60.5" rx="3.6" ry="3.6" />
      <ellipse className="eye" cx="6" cy="-60.5" rx="3.6" ry="3.6" />
      <Prop stage={stage} />
    </g>
    {state === 'pending' && (
      <text className="zz" x="16" y="-80">
        z z
      </text>
    )}
    {state === 'done' && (
      <g transform="translate(-26,-86)">
        <circle className="badge-ok" r="7" />
        <path d="M-3.5 0 l2.5 2.5 l4.5 -5" stroke="#0b1020" strokeWidth="2" fill="none" />
      </g>
    )}
    {state === 'failed' && (
      <g transform="translate(-26,-86)">
        <circle className="badge-bad" r="7" />
        <text y="3.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#0b1020">
          !
        </text>
      </g>
    )}
  </g>
);
