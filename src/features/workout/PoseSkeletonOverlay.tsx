import { StyleSheet } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';

import type { PoseLandmarkPoint } from '../../types/vision';

const CONNECTIONS: [string, string][] = [
  ['NOSE', 'LEFT_SHOULDER'],
  ['NOSE', 'RIGHT_SHOULDER'],
  ['LEFT_SHOULDER', 'RIGHT_SHOULDER'],
  ['LEFT_SHOULDER', 'LEFT_ELBOW'],
  ['LEFT_ELBOW', 'LEFT_WRIST'],
  ['RIGHT_SHOULDER', 'RIGHT_ELBOW'],
  ['RIGHT_ELBOW', 'RIGHT_WRIST'],
  ['LEFT_SHOULDER', 'LEFT_HIP'],
  ['RIGHT_SHOULDER', 'RIGHT_HIP'],
  ['LEFT_HIP', 'RIGHT_HIP'],
  ['LEFT_HIP', 'LEFT_KNEE'],
  ['LEFT_KNEE', 'LEFT_ANKLE'],
  ['RIGHT_HIP', 'RIGHT_KNEE'],
  ['RIGHT_KNEE', 'RIGHT_ANKLE'],
  ['LEFT_ANKLE', 'LEFT_HEEL'],
  ['LEFT_HEEL', 'LEFT_FOOT_INDEX'],
  ['LEFT_ANKLE', 'LEFT_FOOT_INDEX'],
  ['RIGHT_ANKLE', 'RIGHT_HEEL'],
  ['RIGHT_HEEL', 'RIGHT_FOOT_INDEX'],
  ['RIGHT_ANKLE', 'RIGHT_FOOT_INDEX'],
];

const MINIMUM_VISIBILITY = 0.35;

export function PoseSkeletonOverlay({
  landmarks,
  mirrored,
}: {
  landmarks?: PoseLandmarkPoint[];
  mirrored?: boolean;
}) {
  if (!landmarks?.length) return null;

  const visiblePoints = new Map(
    landmarks
      .filter(point => point.visibility >= MINIMUM_VISIBILITY)
      .map(point => [point.name, point]),
  );
  const displayX = (point: PoseLandmarkPoint) =>
    mirrored ? 1 - point.x : point.x;

  return (
    <Svg
      pointerEvents="none"
      preserveAspectRatio="none"
      style={StyleSheet.absoluteFill}
      viewBox="0 0 1 1"
    >
      {CONNECTIONS.map(([fromName, toName]) => {
        const from = visiblePoints.get(fromName);
        const to = visiblePoints.get(toName);
        if (!from || !to) return null;

        return (
          <Line
            key={`${fromName}-${toName}`}
            stroke="#C9F26B"
            strokeLinecap="round"
            strokeWidth={0.009}
            x1={displayX(from)}
            x2={displayX(to)}
            y1={from.y}
            y2={to.y}
          />
        );
      })}

      {[...visiblePoints.values()].map(point => (
        <Circle
          key={point.name}
          cx={displayX(point)}
          cy={point.y}
          fill="#3FA36C"
          r={0.014}
          stroke="#FFFFFF"
          strokeWidth={0.004}
        />
      ))}
    </Svg>
  );
}
