export type Target = {
  key: string;
  type: "BOOKING" | "INSTALLMENT" | "DEV_CHARGE";
  targetId: string;
  bmrPropertyId: string | null;
  label: string;
  available: number;
  fixed: boolean;
};
