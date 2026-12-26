"use client";

import { areaCodes, provinces, zones, type CustomerForm } from "@/lib/dominican-republic";
import type { Translate } from "@/lib/i18n";

type CustomerFieldsProps = { value: CustomerForm; onChange: (value: CustomerForm) => void; t: Translate };

export default function CustomerFields({ value, onChange, t }: CustomerFieldsProps) {
  const set = (change: Partial<CustomerForm>) => onChange({ ...value, ...change });

  // Al pegar un número completo se separa solo; al escribir se aceptan 7 dígitos.
  function setPhone(text: string) {
    const digits = text.replace(/\D/g, "");
    const complete = digits.match(/^1?(809|829|849)(\d{7})$/);
    set(complete ? { areaCode: complete[1], phoneNumber: complete[2] } : { phoneNumber: digits.slice(0, 7) });
  }

  return (
    <>
      <label>{t("Nombre")}<input required minLength={2} maxLength={60} autoComplete="given-name" value={value.firstName} onChange={(event) => set({ firstName: event.target.value })} /></label>
      <label>{t("Apellido")}<input required minLength={2} maxLength={60} autoComplete="family-name" value={value.lastName} onChange={(event) => set({ lastName: event.target.value })} /></label>
      <div className="phone-fields">
        <label>{t("Código de área")}
          <select required value={value.areaCode} onChange={(event) => set({ areaCode: event.target.value })}>
            <option value="" disabled>{t("Elige")}</option>
            {areaCodes.map((code) => <option key={code}>{code}</option>)}
          </select>
        </label>
        <label>{t("Teléfono (7 dígitos)")}<input required type="tel" inputMode="numeric" autoComplete="tel-local" pattern="[0-9]{7}" title={t("Escribe los 7 dígitos del teléfono.")} placeholder="1234567" value={value.phoneNumber} onChange={(event) => setPhone(event.target.value)} /></label>
      </div>
      <AddressFields value={value} onChange={set} t={t} />
    </>
  );
}

export type AddressForm = Pick<CustomerForm, "province" | "municipality" | "sector" | "address">;

export function AddressFields({ value, onChange: set, t }: { value: AddressForm; onChange: (change: Partial<AddressForm>) => void; t: Translate }) {
  return (
    <>
      <label>{t("Provincia")}
        <select required autoComplete="address-level1" value={value.province} onChange={(event) => set({ province: event.target.value, municipality: "" })}>
          <option value="" disabled>{t("Elige la provincia")}</option>
          {provinces.map((province) => <option key={province}>{province}</option>)}
        </select>
      </label>
      <label>{t("Municipio o zona")}
        <select required autoComplete="off" disabled={!value.province} value={zones[value.province]?.includes(value.municipality) ? value.municipality : ""} onChange={(event) => set({ municipality: event.target.value })}>
          <option value="" disabled>{value.province ? t("Elige el municipio o zona") : t("Elige primero la provincia")}</option>
          {zones[value.province]?.map((zone) => <option key={zone}>{zone}</option>)}
        </select>
      </label>
      <label>{t("Sector o barrio")}<input required minLength={2} maxLength={80} value={value.sector} onChange={(event) => set({ sector: event.target.value })} /></label>
      <label>{t("Dirección de entrega")}<input required minLength={5} maxLength={250} autoComplete="street-address" value={value.address} onChange={(event) => set({ address: event.target.value })} /></label>
    </>
  );
}
