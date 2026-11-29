// Shapes shared by the Quick Add screen and its server code (no server-only imports here).
export type Flag = "missing" | "uncertain";
export type DraftItem = {
  name: string; description: string; variation: string; quantity: number; price: number | null; image_index: number | null;
};
export type Draft = {
  customer_name: string;
  customer_phone: string;
  additional_phone: string;
  area_id: string | null;
  address: string;
  location_link: string;
  delivery_instructions: string;
  notes: string;
  items: DraftItem[];
  total_in_message: number | null;
  flags: Record<string, Flag>;
  images: { index: number; kind: "product_photo" | "chat_screenshot" | "other" }[];
  aiUsed: boolean;
  warnings: string[];
};
