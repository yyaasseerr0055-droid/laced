declare module "*/cart_delivery_options_discounts_generate_run.js" {
  export function cartDeliveryOptionsDiscountsGenerateRun(input: unknown): {
    operations: { deliveryDiscountsAdd: { candidates: { value: { percentage: { value: string } } }[] } }[];
  };
}
