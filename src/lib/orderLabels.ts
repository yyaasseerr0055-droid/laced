import type { Key } from "@/lib/i18n";

export function orderFormLabels(t: (k: Key) => string, saveKey: Key = "saveOrder") {
  return {
    customerSection: t("customerSection"), customerName: t("customerName"), customerPhone: t("customerPhone"),
    area: t("area"), chooseArea: t("chooseArea"), address: t("address"), locationLink: t("locationLink"), notes: t("notes"),
    itemsSection: t("itemsSection"), product: t("product"), size: t("size"), qty: t("qty"), price: t("price"),
    addItem: t("addItem"), removeItem: t("removeItem"), codTotal: t("codTotal"), assignSection: t("assignSection"),
    assignLater: t("assignLater"), deliveryDate: t("deliveryDate"), save: t(saveKey), cancel: t("cancel"), currency: t("currency"),
  };
}
