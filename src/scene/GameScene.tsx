import { Canvas } from "@react-three/fiber";

export default function GameScene() {
  return (
    <Canvas camera={{ position: [3, 2.4, 5], fov: 32 }} dpr={[1, 1.5]}>
      <ambientLight intensity={1.65} />
      <directionalLight position={[3, 5, 2]} intensity={2.6} />
      <mesh>
        <boxGeometry args={[1.85, 1.85, 1.85]} />
        <meshStandardMaterial color="#ed3044" />
      </mesh>
      <mesh>
        <boxGeometry args={[1.87, 1.87, 0.36]} />
        <meshStandardMaterial color="#ffce55" />
      </mesh>
      <mesh>
        <boxGeometry args={[0.36, 1.88, 1.87]} />
        <meshStandardMaterial color="#ffce55" />
      </mesh>
    </Canvas>
  );
}
