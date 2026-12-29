"use client";

import type { ReactNode } from "react";
import SearchPicker from "@/components/search-picker";
import { areaCodes, provinces, zones, type CustomerForm } from "@/lib/dominican-republic";
import type { Translate } from "@/lib/i18n";

/** El nombre de un campo obligatorio, con su asterisco. */
export const Must = ({ children }: { children: ReactNode }) => <span>{children} <i className="required-mark" aria-hidden="true">*</i></span>;

/** Los datos que le faltan a quien ya era cliente. La provincia incluye su municipio. */
export type MissingField = "last_name" | "province" | "sector" | "address";
type CustomerFieldsProps = { value: CustomerForm; onChange: (value: CustomerForm) => void; t: Translate; /** Si ya es cliente, solo se le pide lo que falta. */ missing?: MissingField[]; /** Lo que se dice debajo del teléfono. */ note?: ReactNode; /** El teléfono ya está confirmado: no se pregunta. */ hidePhone?: boolean };

export default function CustomerFields({ value, onChange, t, missing, note, hidePhone }: CustomerFieldsProps) {
  const set = (change: Partial<CustomerForm>) => onChange({ ...value, ...change });

  // Al pegar un número completo se separa solo; al escribir se aceptan 7 dígitos.
  function setPhone(text: string) {
    const digits = text.replace(/\D/g, "");
    const complete = digits.match(/^1?(809|829|849)(\d{7})$/);
    set(complete ? { areaCode: complete[1], phoneNumber: complete[2] } : { phoneNumber: digits.slice(0, 7) });
  }

  return (
    <>
      <label><Must>{t("Nombre")}</Must><input required minLength={2} maxLength={60} autoComplete="given-name" value={value.firstName} onChange={(event) => set({ firstName: event.target.value })} /></label>
      <label><Must>{t("Apellido")}</Must><input required minLength={2} maxLength={60} autoComplete="family-name" value={value.lastName} onChange={(event) => set({ lastName: event.target.value })} /></label>
      {!hidePhone && <div className="phone-fields">
        <label><Must>{t("Código de área")}</Must>
          <select required value={value.areaCode} onChange={(event) => set({ areaCode: event.target.value })}>
            <option value="" disabled>{t("Elige")}</option>
            {areaCodes.map((code) => <option key={code}>{code}</option>)}
          </select>
        </label>
        <label><Must>{t("Teléfono (7 dígitos)")}</Must><input required type="tel" inputMode="numeric" autoComplete="tel-local" pattern="[0-9]{7}" title={t("Escribe los 7 dígitos del teléfono.")} placeholder="1234567" value={value.phoneNumber} onChange={(event) => setPhone(event.target.value)} /></label>
      </div>}
      {note}
      <AddressFields value={value} onChange={set} t={t} missing={missing} />
    </>
  );
}

const listOf = (names: readonly string[] = []) => names.map((name) => ({ id: name, name }));

export type AddressForm = Pick<CustomerForm, "province" | "municipality" | "sector" | "address">;

export function AddressFields({ value, onChange: set, t, missing }: { value: AddressForm; onChange: (change: Partial<AddressForm>) => void; t: Translate; missing?: MissingField[] }) {
  const asks = (field: MissingField) => !missing || missing.includes(field);
  return (
    <>
      {asks("province") && <><SearchPicker label={<Must>{t("Provincia")}</Must>} name={t("Provincia")} options={listOf(provinces)} value={value.province}
        placeholder={t("Elige la provincia")} searching={t("Escribe para buscar")} empty={t("No hay ninguna zona con ese nombre.")}
        onChange={(province) => set({ province, municipality: "" })} />
      <SearchPicker label={<Must>{t("Municipio o zona")}</Must>} name={t("Municipio o zona")} options={listOf(zones[value.province])} value={value.municipality} disabled={!value.province}
        placeholder={value.province ? t("Elige el municipio o zona") : t("Elige primero la provincia")} searching={t("Escribe para buscar")} empty={t("No hay ninguna zona con ese nombre.")}
        onChange={(municipality) => set({ municipality })} /></>}
      {asks("sector") && <label><Must>{t("Sector o barrio")}</Must><input required minLength={2} maxLength={80} value={value.sector} onChange={(event) => set({ sector: event.target.value })} /></label>}
      {asks("address") && <label><Must>{t("Dirección de entrega")}</Must><input required minLength={5} maxLength={250} autoComplete="street-address" value={value.address} onChange={(event) => set({ address: event.target.value })} /></label>}
    </>
  );
}
