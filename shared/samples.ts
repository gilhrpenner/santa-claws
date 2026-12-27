import type { Prize } from "./contract";

// Toy catalogue for practice and the explicitly seeded development pile. Never expose the contents of an unopened slot.
export const samples: Prize[][] = [
  [
    { name: "Cocoa cauldron", cents: 2900, shape: "mug", color: "#e24355" },
    { name: "Elf earmuffs", cents: 3900, shape: "hat", color: "#449f8c" },
    { name: "Gingerbread bear", cents: 4500, shape: "plush", color: "#db7939" },
  ],
  [
    { name: "Blizzard boots", cents: 9500, shape: "shoe", color: "#7552be" },
    { name: "Candy cane radar", cents: 24500, shape: "gadget", color: "#28c4bf" },
    { name: "Snowball launcher", cents: 41000, shape: "tool", color: "#dd5a3c" },
  ],
  [
    { name: "Rocket sled", cents: 55000, shape: "vehicle", color: "#d64c4c" },
    { name: "Pocket North Pole", cents: 87500, shape: "box", color: "#359fc0" },
    { name: "Bottled aurora", cents: 145000, shape: "bottle", color: "#69e8a7" },
  ],
  [
    { name: "Time-travel toaster", cents: 260000, shape: "gadget", color: "#ffad40" },
    { name: "Flying cookie car", cents: 310000, shape: "vehicle", color: "#be5c38" },
    { name: "Unlimited pudding", cents: 345000, shape: "food", color: "#8763b3" },
  ],
];
