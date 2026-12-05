import { bridgeEnabled } from "@/lib/deliveryEvents";
import type { Key } from "@/lib/i18n";

export function orderFormLabels(t: (k: Key) => string, saveKey: Key = "saveOrder") {
  return {
    customerSection: t("customerSection"), customerName: t("customerName"), customerPhone: t("customerPhone"),
    additionalPhone: t("additionalPhone"), optional: t("optional"), area: t("area"), chooseArea: t("chooseArea"),
    address: t("address"), locationLink: t("locationLink"), deliveryDate: t("deliveryDate"),
    deliveryInstructions: t("deliveryInstructions"), notes: t("notes"), ...(bridgeEnabled() ? { storeOrderRef: t("storeOrderRef"), storeOrderRefHint: t("storeOrderRefHint") } : {}),
    itemsSection: t("itemsSection"), product: t("product"), description: t("description"), variation: t("variation"),
    qty: t("qty"), price: t("price"), addPhoto: t("addPhoto"), changePhoto: t("changePhoto"), removePhoto: t("removePhoto"),
    addItem: t("addItem"), removeItem: t("removeItem"), codTotal: t("codTotal"), assignSection: t("assignSection"),
    needFields: t("needFields"), phoneLooksWrong: t("phoneLooksWrong"), needItem: t("needItem"), somethingWrong: t("somethingWrong"),
    assignLater: t("assignLater"), save: t(saveKey), cancel: t("cancel"), currency: t("currency"),
  };
}
