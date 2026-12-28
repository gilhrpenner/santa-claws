import { Bloom, EffectComposer, N8AO, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { memo } from "react";

/** Glow, contact shadows and grading for the high-quality picture. Loaded only when used. */
export default memo(function Finish() {
  return (
    <EffectComposer multisampling={4}>
      <N8AO halfRes aoRadius={0.9} distanceFalloff={0.7} intensity={2.4} color="#2a0a1c" quality="performance" />
      <Bloom mipmapBlur intensity={0.7} luminanceThreshold={1.12} luminanceSmoothing={0.2} radius={0.7} />
      <Vignette offset={0.22} darkness={0.62} />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
    </EffectComposer>
  );
});
