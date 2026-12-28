import './style/Dice.css';

// Cube rotation (degrees) needed to bring a given face value to the front.
const faceRotation: Record<number, { x: number; y: number }> = {
  1: { x: 0, y: 0 },
  2: { x: 0, y: -90 },
  3: { x: -90, y: 0 },
  4: { x: 90, y: 0 },
  5: { x: 0, y: 90 },
  6: { x: 0, y: 180 },
};

// Pip layout per face, as [row, column] cells in a 3x3 grid.
const pipPositions: Record<number, [number, number][]> = {
  0: [],
  1: [[2, 2]],
  2: [[1, 1], [3, 3]],
  3: [[1, 1], [2, 2], [3, 3]],
  4: [[1, 1], [1, 3], [3, 1], [3, 3]],
  5: [[1, 1], [1, 3], [2, 2], [3, 1], [3, 3]],
  6: [[1, 1], [1, 3], [2, 1], [2, 3], [3, 1], [3, 3]],
};

const faceValues = [1, 2, 3, 4, 5, 6];

export interface DieCubeProps {
  value: number;
  spins: number;
  reduced: boolean;
}

export default function DieCube({ value, spins, reduced }: DieCubeProps) {
  const base = faceRotation[value] ?? faceRotation[1];
  // Extra full turns give the tumble; reduced motion snaps straight to the face.
  const extra = reduced ? 0 : spins * 360;
  const cubeStyle = {
    transform: `rotateX(${base.x + extra}deg) rotateY(${base.y + extra}deg)`,
    transition: reduced ? 'none' : undefined,
  };
  return (
    <div className="die">
      <div className="die__cube" style={cubeStyle}>
        {faceValues.map((face) => (
          <div key={face} className={`die__face die__face--${face}`}>
            {pipPositions[face].map(([row, column]) => (
              <span
                key={`${row}-${column}`}
                className="die__pip"
                style={{ gridRow: row, gridColumn: column }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
