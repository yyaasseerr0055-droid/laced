/**
 * Free shipping for members whose tier includes it.
 * The membership value is an app-owned metafield written only by the LACED server
 * after it verifies the tier — customers cannot change it.
 * @param {any} input
 */
export function cartDeliveryOptionsDiscountsGenerateRun(input) {
  const classes = input?.discount?.discountClasses ?? [];
  if (!classes.includes("SHIPPING")) return { operations: [] };
  const m = input?.cart?.buyerIdentity?.customer?.membership?.jsonValue;
  if (!m || m.free_shipping !== true) return { operations: [] };
  const groups = input?.cart?.deliveryGroups ?? [];
  if (groups.length === 0) return { operations: [] };
  return {
    operations: [
      {
        deliveryDiscountsAdd: {
          selectionStrategy: "ALL",
          candidates: groups.map((g) => ({
            targets: [{ deliveryGroup: { id: g.id } }],
            value: { percentage: { value: "100.0" } },
            message: "LACED Members free shipping",
          })),
        },
      },
    ],
  };
}
