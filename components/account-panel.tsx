"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type InputHTMLAttributes } from "react";
import type { User } from "@supabase/supabase-js";
import { reportBackground } from "@/lib/background-error";
import { forgetAccount, getSavedAccounts, getSupabaseBrowserClient, isMyPassword, saveAccount, setRememberSession, shouldRememberSession, signOutOfDevice, type SavedAccount } from "@/lib/supabase-browser";
import { askSavedPassword, offerToSavePassword } from "@/lib/browser-passwords";
import CustomerFields, { AddressFields, Must, type MissingField } from "@/components/customer-fields";
import MyOrders from "@/components/my-orders";
import { MyReviews } from "@/components/product-reviews";
import ProfilePhoto from "@/components/profile-photo";
import EditAccount from "@/components/edit-account";
import FaceAccess, { FaceIcon } from "@/components/face-access";
import FaceCamera, { type FaceCapture } from "@/components/face-camera";
import PendingEmail from "@/components/pending-email";
import PhoneCheck from "@/components/phone-check";
import PhoneRecovery, { askRecovery, recoveryProblems, type Recovery } from "@/components/phone-recovery";
import { canReadFaces, forgetFace, hasFace, isFaceOf, moveFace, saveFace } from "@/lib/device-face";
import { isPracticeUser, openPractice } from "@/lib/practice";
import ProblemReport from "@/components/problem-report";
import { customerPhone, emptyCustomer, formatPhone, zones, type CustomerForm } from "@/lib/dominican-republic";
import type { Translate } from "@/lib/i18n";
import { isStaffDevice, isStaffRole, isStorePreview, loginEmail, markStaffDevice, usernameField, usernameOf, type StaffRole } from "@/lib/staff";

type AccountMode = "login" | "register" | "verify" | "forgot" | "new-password";
type Profile = { full_name: string; role: "customer" | StaffRole; username?: string | null; phone?: string | null; /** Vacío si todavía no confirma su WhatsApp. */ phone_verified_at?: string | null };
/** La cuenta que se acaba de crear en esta pestaña, para seguir con su WhatsApp al volver. */
const newAccountKey = "winkel-cuenta-nueva";
const newEmailKey = "winkel-cuenta-nueva-correo";
/** La prueba de que esta pestaña creó la cuenta, para entrar sola cuando se confirme el correo. */
const newTicketKey = "winkel-cuenta-nueva-prueba";
const usernameErrors: Record<string, string> = {
  USERNAME_TAKEN: "Ese usuario ya existe. Escribe otro.",
  INVALID_USERNAME: "El usuario lleva de 3 a 30 letras o números, sin espacios, acentos ni ñ.",
};

/** Lo que se sabe del teléfono escrito: ya tiene cuenta, o ya era cliente y le faltan esos datos. */
type Known = { phone: string; account?: true; missing?: MissingField[] };

type AccountPanelProps = {
  open: boolean;
  onClose: () => void;
  onOpen: () => void;
  /** La cuenta acaba de recibir su código de cliente. */
  onActivated: () => void;
  /** Entró con el código de cliente cancelado: la tienda se cierra para esa cuenta. */
  onCancelled: () => void;
  /** Solo si hay artículos en el carrito. */
  onBackToCart?: () => void;
  t: Translate;
};

const activationErrors: Record<string, string> = {
  PHONE_UNVERIFIED: "Confirma primero tu WhatsApp.",
  PHONE_TAKEN: "Ese teléfono ya pertenece a otra cuenta. Usa otro número o comunícate con Winkel.",
  INVALID_PHONE: "El teléfono debe tener código 809, 829 o 849 y 7 dígitos más.",
};

// Lo que la persona ya dio al crear su cuenta no se le vuelve a pedir en blanco.
function knownCustomer(user: User, fullName: string): CustomerForm {
  const data = user.user_metadata as Record<string, unknown>;
  const text = (key: string) => typeof data[key] === "string" ? data[key] : "";
  const [firstName = "", ...lastName] = (fullName || text("full_name")).trim().split(/\s+/);
  const phone = text("phone").replace(/\D/g, "").match(/^1?(809|829|849)(\d{7})$/);
  return {
    firstName: text("first_name") || firstName,
    lastName: text("last_name") || lastName.join(" "),
    areaCode: phone?.[1] ?? "",
    phoneNumber: phone?.[2] ?? "",
    province: text("province"),
    municipality: text("municipality"),
    sector: text("sector"),
    address: text("address"),
  };
}

const icons = {
  mail: "M4 6h16v12H4ZM4 7l8 6 8-6",
  lock: "M6 11h12v9H6ZM9 11V8a3 3 0 0 1 6 0v3M12 15v2",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  hidden: "M4 4l16 16M9.9 5.8A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-3 3.6M6.4 7.6A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9M10 10a3 3 0 0 0 4 4",
  close: "M7 7l10 10M17 7 7 17",
  arrow: "M5 12h14M13 6l6 6-6 6",
  bag: "M5 8h14l-1 12H6ZM9 8V6a3 3 0 0 1 6 0v2",
  edit: "M4 20h4L19 9l-4-4L4 16ZM13 7l4 4",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 3-6 8-6s8 2 8 6",
  exit: "M14 4H5v16h9M10 12h11M17 8l4 4-4 4",
} as const;
const Icon = ({ name }: { name: keyof typeof icons }) => <svg className="account-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={icons[name]} /></svg>;

/** Un campo de correo o usuario. En cuanto tiene algo escrito, sale la X que lo borra entero. */
function ClearableField({ label, marked, hint, clearLabel, value, onChange, onClear, ...input }: { label: string; marked?: boolean; hint?: string; clearLabel: string; value: string; onChange: (value: string) => void; onClear?: () => void } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="account-field">
      <label htmlFor={input.id}>{marked ? <Must>{label}</Must> : label}</label>
      <div className="account-input">
        <Icon name="mail" />
        <input {...input} ref={inputRef} value={value} onChange={(event) => onChange(event.target.value)} />
        {value && <button type="button" aria-label={clearLabel} title={clearLabel} onClick={() => { onChange(""); onClear?.(); inputRef.current?.focus(); }}><Icon name="close" /></button>}
      </div>
      {hint && <small className="account-hint" role="status">{hint}</small>}
    </div>
  );
}

const keepPassed = () => {};

const signUpErrors: Record<string, string> = {
  phone: "El teléfono debe tener código 809, 829 o 849 y 7 dígitos más.",
  phone_taken: "Ese número de teléfono ya está registrado. Inicia sesión si ya tienes una cuenta.",
  email: "Revisa el correo electrónico.",
  password: "Esa contraseña es muy fácil de adivinar. Prueba con otra.",
  many: "Hubo demasiados intentos. Espera un momento y vuelve a intentarlo.",
  consent: "Marca las dos casillas para crear tu cuenta.",
};
/** Crea la cuenta en la tienda, o encuentra la que quedó sin confirmar. */
async function askSignUp(body: Record<string, unknown>) {
  const response = await fetch("/api/sign-up", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return await response.json().catch(() => ({ state: "failed" })) as { state: string; account?: string; emailed?: boolean; ticket?: string };
}

/** El enlace que confirma el correo de una cuenta nueva sale por el servicio de correos de la tienda. */
async function sendEmailLink(to: { account: string } | { email: string } | { recover: string }) {
  const response = await fetch("/api/email-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(to) }).catch(() => null);
  return response?.ok ? (await response.json() as { state: "sent" | "asked" | "wait" | "many" | "confirmed" | "unknown" }).state : "failed";
}

/** Quita el teclado del teléfono y sube hasta la cámara. */
function showCamera(camera: HTMLElement | null) {
  if (!camera) return;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  camera.closest(".account-drawer")?.scrollTo({ top: 0 });
}

export default function AccountPanel({ open, onClose, onOpen, onActivated, onCancelled, onBackToCart, t }: AccountPanelProps) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [editing, setEditing] = useState(false);
  /** Ya entró con su código, pero le faltan estos datos. */
  const [incomplete, setIncomplete] = useState<MissingField[] | null>(null);
  const [newAccount, setNewAccount] = useState("");
  /** A qué correo se le mandó el enlace. */
  const [newEmail, setNewEmail] = useState("");
  /** Solo se acuerda de su teléfono: el que va a recibir el código, y lo que se recuperó al escribirlo. */
  const [recovering, setRecovering] = useState("");
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [known, setKnown] = useState<Known | null>(null);
  const [mode, setMode] = useState<AccountMode>("login");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [confirmEmail, setConfirmEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  /** Las dos casillas obligatorias para crear la cuenta. Nunca salen marcadas de antemano. */
  const [acceptsPrivacy, setAcceptsPrivacy] = useState(false);
  const [isAdult, setIsAdult] = useState(false);
  /** El campo donde se intentó copiar o pegar. */
  const [blockedField, setBlockedField] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [accounts, setAccounts] = useState<SavedAccount[]>([]);
  /** Con la cámara abierta: las cuentas que puede abrir ese rostro, o el correo donde se está guardando por primera vez. */
  const [facing, setFacing] = useState<{ accounts: SavedAccount[] } | { saving: string } | null>(null);
  /** Quiere entrar con el rostro y aquí no está guardado: se escanea en cuanto entre con su contraseña. */
  const [wantsFace, setWantsFace] = useState(false);
  const [faceHint, setFaceHint] = useState("");
  const [canUseFace, setCanUseFace] = useState(false);
  useEffect(() => setCanUseFace(canReadFaces()), []);
  const [customer, setCustomer] = useState(emptyCustomer);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const supabase = getSupabaseBrowserClient();
  const router = useRouter();

  useEffect(() => {
    setShowPassword(false);
    setConfirmPassword("");
    setBlockedField("");
    setFacing(null);
    setWantsFace(false);
    setFaceHint("");
    setRecovering("");
    setRecovery(null);
  }, [mode, open]);

  // Quien ya compraba en la tienda se reconoce por su teléfono: no se registra dos veces y solo llena lo que falta.
  const typedPhone = (mode === "register" && !user) || (needsCode && !incomplete) ? (user && profile?.phone_verified_at && profile.phone) || customerPhone(customer) : null;
  useEffect(() => {
    if (!supabase || !typedPhone) return;
    let active = true;
    const timer = window.setTimeout(() => void supabase.rpc("known_customer", { p_phone: typedPhone }).then(({ data, error }) => {
      // Sin respuesta se piden todos los datos, y al guardar tampoco se duplica.
      if (error) console.warn("No se pudo comprobar el teléfono.", error);
      if (active) setKnown(data && !error ? { ...data as Omit<Known, "phone">, phone: typedPhone } : null);
    }), 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [supabase, typedPhone]);

  useEffect(() => {
    // El recordatorio de WhatsApp trae cuál es la cuenta: abre donde se pide otro enlace o se cambia el correo.
    const url = new URL(window.location.href);
    const reminded = url.searchParams.get("account") === "correo" && url.searchParams.get("cuenta");
    if (reminded && /^[0-9a-f-]{36}$/i.test(reminded)) {
      if (reminded !== window.sessionStorage.getItem(newAccountKey)) {
        window.sessionStorage.setItem(newAccountKey, reminded);
        window.sessionStorage.removeItem(newEmailKey);
        window.sessionStorage.removeItem(newTicketKey);
      }
      url.searchParams.delete("account");
      url.searchParams.delete("cuenta");
      window.history.replaceState(null, "", url);
      window.setTimeout(onOpen, 0);
    }
    const created = window.sessionStorage.getItem(newAccountKey);
    if (created) {
      setNewAccount(created);
      setNewEmail(window.sessionStorage.getItem(newEmailKey) ?? "");
      setMode("verify");
    }
    setRemember(shouldRememberSession());
    const saved = getSavedAccounts();
    setAccounts(saved);
    // El correo de la última cuenta ya sale escrito.
    if (saved[0]) setEmail((current) => current || usernameOf(saved[0].email) || saved[0].email);
  }, [onOpen]);

  useEffect(() => {
    if (!supabase) return;

    // Con "#" en la dirección hay un enlace de correo que Supabase debe procesar antes.
    if (isStaffDevice() && !isStorePreview() && !window.location.hash) {
      window.location.replace("/admin");
      return;
    }

    let active = true;
    const loadProfile = async (accountId: string) => {
      const { data: codeStatus, error: codeError } = await supabase.rpc("my_code_status");
      if (codeError) reportBackground("No se pudo comprobar el código del cliente.", codeError);
      if (codeStatus === "cancelled" || codeStatus === "permanent") {
        if (active) onCancelled();
        return;
      }
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", accountId)
        .maybeSingle();
      if (error) {
        reportBackground("No se pudo cargar el perfil de Winkel.", error);
        return;
      }
      if (!active) return;
      const { data: lacking } = data?.role === "customer" && codeStatus ? await supabase.rpc("my_missing_data") : { data: null };
      if (!active) return;
      const lacks = (lacking as MissingField[] | null)?.length ? lacking as MissingField[] : null;
      setIncomplete(lacks);
      const missingCode = data?.role === "customer" && ((!codeError && codeStatus === null) || lacks !== null);
      setNeedsCode(missingCode);
      if (missingCode) {
        const { data: account } = await supabase.auth.getUser();
        if (!active) return;
        const known = account.user && knownCustomer(account.user, data.full_name);
        // La sesión se renueva sola: no borra lo que la persona ya escribió.
        if (known) setCustomer((current) => current === emptyCustomer ? known : current);
      }
      setProfile(data as Profile | null);
      markStaffDevice(isStaffRole(data?.role));
    };

    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        reportBackground("No se pudo recuperar la sesión de Winkel.", error);
        return;
      }
      if (!active) return;
      setUser(data.session?.user ?? null);
      if (data.session?.user) void loadProfile(data.session.user.id);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY") {
        setMode("new-password");
        setNotice("Crea una contraseña nueva para tu cuenta.");
        setErrorMessage("");
        window.setTimeout(onOpen, 0);
      }
      setUser(session?.user ?? null);
      if (session?.user) void loadProfile(session.user.id);
      else setProfile(null);
      if (session?.user) {
        window.sessionStorage.removeItem(newAccountKey);
        window.sessionStorage.removeItem(newTicketKey);
        setNewAccount("");
      }
      if (event === "SIGNED_IN" && session?.user.email_confirmed_at) {
        setNotice("Tu correo está verificado y ya iniciaste sesión.");
        setErrorMessage("");
      }
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, [onCancelled, onClose, onOpen, supabase]);

  useEffect(() => {
    if (!open) return;
    setNotice("");
    setErrorMessage("");

    const url = new URL(window.location.href);
    if (url.searchParams.get("account") === "inactividad" && !user) setNotice("Winky cerró tu sesión porque no hubo respuesta. Entra otra vez con tu contraseña.");
    if (url.searchParams.get("account") === "pausa" && !user) setNotice("Un administrador puso que vas a estar fuera de la computadora, y se cerró tu sesión. Cuando regreses, entra otra vez con tu contraseña.");
    if (url.searchParams.get("account") !== "verified") return;

    const fragment = new URLSearchParams(url.hash.slice(1));
    const errorCode = fragment.get("error_code");
    if (errorCode === "otp_expired" || errorCode === "access_denied") {
      setMode("verify");
      setErrorMessage("El enlace de verificación venció o ya fue usado. Escribe tu correo y solicita uno nuevo.");
    } else if (fragment.has("error")) {
      setMode("verify");
      setErrorMessage("No se pudo verificar el correo. Solicita un nuevo enlace e inténtalo otra vez.");
    } else if (user?.email_confirmed_at) {
      setNotice("Correo verificado. Ya puedes continuar en Winkel.");
    }
  }, [open, user]);

  // El correo se puede confirmar en otro equipo: esta página pregunta y, cuando esté, entra sola.
  const entering = useRef(false);
  useEffect(() => {
    if (!supabase || !newAccount || user) return;
    let active = true;
    const look = async () => {
      if (entering.current) return;
      entering.current = true;
      try {
        const response = await fetch("/api/sign-up/enter", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account: newAccount, ticket: window.sessionStorage.getItem(newTicketKey) }) });
        const answer = await response.json() as { state: string; email?: string; token?: string };
        if (!active) return;
        if (answer.state === "enter" && answer.token && answer.email) {
          setRememberSession(remember);
          const { error } = await supabase.auth.verifyOtp({ type: "email", token_hash: answer.token });
          if (error) throw error;
          if (remember) setAccounts(saveAccount({ email: answer.email, name: "", token: "" }));
          setPassword("");
          setConfirmPassword("");
          setMode("login");
        } else if (answer.state === "confirmed") {
          window.sessionStorage.removeItem(newAccountKey);
          setNewAccount("");
          setMode("login");
          setErrorMessage("");
          setNotice("Tu correo ya está confirmado. Inicia sesión.");
        }
      } catch (error) {
        reportBackground("No se pudo entrar sola la cuenta nueva.", error);
      } finally {
        entering.current = false;
      }
    };
    void look();
    const timer = window.setInterval(() => void look(), 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, [newAccount, remember, supabase, user]);

  const isStaff = user !== null && isStaffRole(profile?.role);
  const choosingPassword = mode === "new-password";
  useEffect(() => {
    if (!isStaff || choosingPassword || (isStorePreview() && !open)) return;
    // Sin volver a cargar la página: el toque de «Entrar» le da permiso a la voz de Winky, y al recargar se perdería.
    router.replace("/admin");
  }, [choosingPassword, isStaff, open, router]);

  if (!open) return null;

  function showError(message: string) {
    setNotice("");
    setErrorMessage(message);
  }

  // Al crear la cuenta el correo y la contraseña se escriben dos veces: copiar el primero repetiría el mismo error.
  const block = (event: ClipboardEvent<HTMLInputElement> | DragEvent<HTMLInputElement>) => {
    event.preventDefault();
    setBlockedField(event.currentTarget.id);
  };
  const match = known && known.phone === typedPhone ? known : null;
  const missing = incomplete ?? (recovery ? undefined : match?.missing);
  const phoneNote = !typedPhone ? mode === "register" && !user && <p className="known-customer is-hint">{t("¿Ya comprabas con nosotros, también cuando éramos Yanges? Escribe el mismo teléfono de siempre y no tendrás que llenar todo otra vez.")}</p>
    : match?.account ? <p className="known-customer is-taken" role="status"><strong>{t("Ese teléfono ya tiene una cuenta.")}</strong> {t("Entra con ella: no hace falta crear otra.")}{!user && <><button type="button" onClick={() => { setMode("login"); setErrorMessage(""); }}>{t("Iniciar sesión")}</button><button className="is-whatsapp" type="button" onClick={() => { setRecovering(typedPhone); setErrorMessage(""); setNotice(""); }}>{t("No recuerdo mi correo: envíame un código por WhatsApp")}</button></>}</p>
    : match?.missing && <p className="known-customer" role="status"><strong>{t("¡Ya eres cliente de Winkel! 🎉")}</strong> {match.missing.some((field) => field !== "last_name") ? t("Guardamos los datos que ya teníamos: solo completa los que faltan.") : t("Ya tenemos tu dirección: solo falta crear tu acceso.")}</p>;
  const typedByHand = { onCopy: block, onCut: block, onPaste: block, onDrop: block, onDragStart: block };
  const hintOf = (id: string) => blockedField === id ? t("Aquí no se puede copiar ni pegar. Escríbelo con el teclado.") : undefined;

  /** El código era correcto: el formulario sale con lo que ya estaba guardado, para corregirlo. */
  function phoneRecovered(found: Recovery) {
    const { saved } = found;
    const [firstName = "", ...lastName] = (saved.full_name ?? "").trim().split(/\s+/);
    const placed = saved.province && saved.municipality && zones[saved.province]?.includes(saved.municipality);
    setCustomer((current) => ({
      ...current,
      firstName: saved.first_name || firstName,
      lastName: saved.last_name || lastName.join(" "),
      province: placed ? saved.province! : "",
      municipality: placed ? saved.municipality! : "",
      sector: saved.sector ?? "",
      address: saved.address ?? "",
    }));
    setEmail("");
    setConfirmEmail("");
    setPassword("");
    setConfirmPassword("");
    setRecovery(found);
  }

  /** Guarda los datos nuevos en la cuenta de siempre y entra con ella. */
  async function finishRecovery(found: Recovery, newEmail: string) {
    const { state } = await askRecovery({
      id: found.id, code: found.code, email: newEmail, password, accepted: acceptsPrivacy && isAdult,
      data: { first_name: customer.firstName.trim(), last_name: customer.lastName.trim(), province: customer.province, municipality: customer.municipality, sector: customer.sector.trim(), address: customer.address.trim() },
    });
    if (state === "expired") {
      setRecovery(null);
      return showError("Pasó mucho tiempo y el código ya no sirve. Pide otro para continuar.");
    }
    if (state !== "saved") return showError(recoveryProblems[state] ?? "No se pudieron guardar tus datos. Inténtalo otra vez.");
    setRememberSession(remember);
    const { error } = await supabase!.auth.signInWithPassword({ email: newEmail, password });
    if (error) {
      console.error("No se pudo entrar después de recuperar la cuenta.", error);
      setMode("login");
      return setNotice("Tus datos se guardaron. Entra con tu correo y tu contraseña nuevos.");
    }
    if (remember) {
      setAccounts(saveAccount({ email: newEmail, name: "", token: "" }));
      void offerToSavePassword(newEmail, password);
    }
    setPassword("");
    setConfirmPassword("");
    setRecovering("");
    setRecovery(null);
    setMode("login");
    setNotice("¡Listo! Tus datos quedaron actualizados y ya entraste en tu cuenta.");
  }

  function linkSentTo(address: string) {
    window.sessionStorage.setItem(newEmailKey, address);
    setNewEmail(address);
  }

  /** Pasó el tiempo para confirmar: la cuenta se borró y hay que crearla de nuevo. Lo que ya se escribió sigue ahí. */
  function registrationGone() {
    window.sessionStorage.removeItem(newAccountKey);
    setNewAccount("");
    setMode("register");
    showError("Ese registro venció porque no se confirmó a tiempo. Crea la cuenta otra vez y te enviamos un código y un enlace nuevos.");
  }

  async function submitAccountForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");

    try {
      let normalizedEmail = mode === "login" ? loginEmail(email) : email.trim().toLowerCase();
      if (mode === "register") {
        const asked = (field: MissingField, text: string) => !missing || missing.includes(field) ? text : "guardado";
        if ([customer.firstName, customer.lastName, asked("sector", customer.sector), asked("address", customer.address), asked("province", customer.province), asked("province", customer.municipality)].some((text) => text.trim().length < 2)) {
          showError("Completa todos los datos marcados con asterisco.");
          return;
        }
        if (normalizedEmail !== confirmEmail.trim().toLowerCase()) {
          showError("Los correos no coinciden. Verifícalos e inténtalo otra vez.");
          return;
        }
        const phone = customerPhone(customer);
        if (!phone) {
          showError("El teléfono debe tener código 809, 829 o 849 y 7 dígitos más.");
          return;
        }
        if (password.length < 8) {
          showError("La contraseña debe tener al menos 8 caracteres.");
          return;
        }
        if (password !== confirmPassword) {
          showError("Las contraseñas no coinciden. Escríbelas otra vez.");
          return;
        }

        if (!acceptsPrivacy || !isAdult) {
          showError("Marca las dos casillas para crear tu cuenta.");
          return;
        }

        if (recovery) return await finishRecovery(recovery, normalizedEmail);

        const wanted = username.trim().toLowerCase();
        if (wanted) {
          const { data: available, error: usernameError } = await supabase.rpc("username_available", { p_username: wanted });
          if (usernameError) reportBackground("No se pudo comprobar el usuario.", usernameError);
          if (usernameError || !available) {
            showError(usernameError ? "No se pudo comprobar el usuario. Inténtalo otra vez o déjalo vacío." : usernameErrors[available === null ? "INVALID_USERNAME" : "USERNAME_TAKEN"]);
            return;
          }
        }

        const answer = await askSignUp({
          email: normalizedEmail,
          password,
          accepted: acceptsPrivacy && isAdult,
          data: {
            full_name: `${customer.firstName.trim()} ${customer.lastName.trim()}`,
            first_name: customer.firstName.trim(),
            last_name: customer.lastName.trim(),
            phone,
            // Lo que ya estaba guardado no se manda.
            ...(customer.province && customer.municipality && { province: customer.province, municipality: customer.municipality }),
            ...(customer.sector.trim() && { sector: customer.sector.trim() }),
            ...(customer.address.trim() && { address: customer.address.trim() }),
            ...(wanted && { username: wanted }),
          },
        });
        if (answer.state === "taken") {
          setMode("login");
          showError("Ese correo ya tiene una cuenta. Inicia sesión.");
          return;
        }
        if (answer.state !== "created" || !answer.account) {
          showError(signUpErrors[answer.state] ?? "No se pudo crear la cuenta. Inténtalo otra vez en un momento.");
          return;
        }
        window.sessionStorage.setItem(newAccountKey, answer.account);
        window.sessionStorage.setItem(newTicketKey, answer.ticket ?? "");
        setNewAccount(answer.account);
        linkSentTo(normalizedEmail);
        if (!answer.emailed) {
          setMode("verify");
          showError("Tu cuenta se creó, pero el correo no salió. Toca «Reenviar verificación».");
          return;
        }
        setMode("verify");
        setNotice("¡Ya casi! Faltan dos pasos: escribir el código que te enviamos por WhatsApp y abrir el enlace que te enviamos al correo. Revisa también el spam.");
        return;
      }

      if (mode === "verify") {
        const sent = await sendEmailLink({ email: normalizedEmail });
        if (sent === "unknown") return registrationGone();
        if (sent === "asked") return setNotice("Si ese correo está pendiente de confirmar, te enviamos el enlace. Revisa también el spam. Si no llega, crea la cuenta otra vez.");
        if (sent === "many") return showError("Pediste muchos enlaces hoy. Inténtalo mañana o escríbele a Winkel por WhatsApp.");
        if (sent === "sent") return setNotice("Enviamos otro enlace de verificación. Revisa tu correo y spam.");
        if (sent === "wait") return setNotice("Espera un minuto antes de pedir otro enlace.");
        if (sent === "confirmed") {
          setMode("login");
          return setNotice("Tu correo ya está confirmado. Inicia sesión.");
        }
        showError("No pudimos enviarte el enlace ahora mismo. Inténtalo otra vez en un momento.");
        return;
      }

      if (mode === "login") {
        // Los que revisan la aplicación van a la copia de práctica: aquí hay clientes de verdad.
        if (isPracticeUser(email)) {
          const problem = await openPractice(email, password);
          if (problem) showError(problem.code === "invalid_credentials" ? "El correo, el teléfono, el usuario o la contraseña no coinciden. Revísalos e inténtalo otra vez." : "No se pudo conectar con el servicio de cuentas. Comprueba tu conexión e inténtalo de nuevo.");
          return;
        }
        setRememberSession(remember);
        // Con usuario o teléfono: el correo del cliente solo llega si la contraseña es la suya. Si no es de un cliente, es del personal.
        if (email.trim() && !email.includes("@")) {
          const { data: found, error: usernameError } = await supabase.rpc("login_email", { p_username: email, p_password: password });
          if (usernameError) reportBackground("No se pudo buscar el usuario.", usernameError);
          if (found === "WAIT") {
            showError("Hubo demasiados intentos. Entra con tu correo o espera 15 minutos.");
            return;
          }
          if (typeof found === "string") normalizedEmail = found;
        }
        if (wantsFace && await isMyPassword(normalizedEmail, password).catch(() => false)) {
          setFacing({ saving: normalizedEmail });
          return;
        }
        const { data, error } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });
        if (error) {
          console.error("No se pudo iniciar sesión en Winkel.", {
            status: error.status,
            code: error.code,
          });
          const errorCode = error.code?.toLowerCase() ?? "";
          // La creó y no la terminó de confirmar: sigue desde ahí, con sus botones para reenviar.
          if (errorCode === "email_not_confirmed") {
            const pending = await askSignUp({ email: normalizedEmail, password, resume: true });
            if (pending.account) {
              window.sessionStorage.setItem(newAccountKey, pending.account);
              window.sessionStorage.setItem(newTicketKey, pending.ticket ?? "");
              setNewAccount(pending.account);
              linkSentTo(normalizedEmail);
              setEmail(normalizedEmail);
              setMode("verify");
              setNotice("Tu cuenta ya está creada. Solo falta confirmarla: escribe el código de WhatsApp y abre el enlace del correo. Si no te llegó, toca «Reenviar verificación».");
              return;
            }
          }
          const errorText = error.message.toLowerCase();
          const message =
            errorCode === "email_not_confirmed" || errorText.includes("email not confirmed")
              ? "Primero verifica tu correo desde el enlace que enviamos. Si venció, solicita otro enlace o regístrate de nuevo."
              : errorCode === "invalid_credentials" || errorText.includes("invalid login credentials")
                ? "El correo, el teléfono, el usuario o la contraseña no coinciden. Revísalos e inténtalo otra vez."
                : error.status === 429
                  ? "Hubo demasiados intentos. Espera un momento y vuelve a intentarlo."
                  : "No se pudo conectar con el servicio de cuentas. Comprueba tu conexión e inténtalo de nuevo.";
          showError(message);
          return;
        }
        if (!data.user.email_confirmed_at) {
          const { error: signOutError } = await supabase.auth.signOut();
          if (signOutError) console.error("No se pudo cerrar la sesión no verificada.", signOutError);
          showError("Debes verificar tu correo antes de iniciar sesión.");
          return;
        }
        setAccounts(remember
          ? saveAccount({ email: normalizedEmail, name: "", token: "" })
          : forgetAccount(normalizedEmail));
        if (remember) void offerToSavePassword(email.trim(), password);
        setPassword("");
        setNotice("Sesión iniciada.");
        return;
      }

      if (mode === "forgot") {
        if (await sendEmailLink({ recover: normalizedEmail }) === "failed") {
          showError("No se pudo enviar el correo de recuperación. Inténtalo de nuevo.");
          return;
        }
        setNotice("Si existe una cuenta con ese correo, recibirás un enlace para restablecer la contraseña.");
        return;
      }

      if (mode === "new-password") {
        if (password.length < 8) {
          showError("La contraseña debe tener al menos 8 caracteres.");
          return;
        }
        if (password !== confirmPassword) {
          showError("Las contraseñas no coinciden. Escríbelas otra vez.");
          return;
        }
        const { error } = await supabase.auth.updateUser({ password });
        if (error) {
          showError("El enlace venció o ya fue usado. Solicita otro correo de recuperación.");
          return;
        }
        setMode("login");
        setPassword("");
        setNotice("Contraseña actualizada. Ya puedes iniciar sesión.");
      }
    } catch (error) {
      console.error("Falló una operación de cuenta de Winkel.", error);
      showError("Ocurrió un error inesperado. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  async function saveUsername(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { data, error } = await supabase.rpc("set_my_username", { p_username: username });
    setBusy(false);
    if (error) {
      const known = Object.keys(usernameErrors).find((code) => error.message.includes(code));
      if (!known) console.error("No se pudo guardar el usuario.", error);
      showError(known ? usernameErrors[known] : "No se pudo guardar el usuario. Inténtalo otra vez.");
      return;
    }
    setProfile((current) => current && { ...current, username: data as string });
    setUsername("");
    setNotice("Usuario guardado. Ya puedes entrar con él o con tu correo.");
  }

  /** Confirmó su WhatsApp después de entrar: puede que con eso ya tenga su código. */
  async function phonePassed() {
    if (!supabase || !user) return;
    const [status, lacking, person] = await Promise.all([supabase.rpc("my_code_status"), supabase.rpc("my_missing_data"), supabase.from("profiles").select("*").eq("id", user.id).maybeSingle<Profile>()]);
    if (status.error || person.error) console.error("No se pudo actualizar la cuenta.", status.error ?? person.error);
    const lacks = (lacking.data as MissingField[] | null)?.length ? lacking.data as MissingField[] : null;
    setIncomplete(lacks);
    if (person.data) setProfile(person.data);
    if (status.data === "active" && !lacks) {
      setNeedsCode(false);
      setNotice("¡Listo! Tu código de cliente está activo. Ya puedes hacer pedidos.");
      onActivated();
    }
  }

  async function activateCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    const phone = customerPhone(customer);
    if (!phone && !incomplete && !profile?.phone_verified_at) {
      showError(activationErrors.INVALID_PHONE);
      return;
    }
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    try {
      const { error } = await supabase.rpc("activate_my_customer", {
        p_first_name: customer.firstName.trim(),
        p_last_name: customer.lastName.trim(),
        p_phone: phone ?? "",
        p_province: customer.province,
        p_municipality: customer.municipality,
        p_sector: customer.sector.trim(),
        p_address: customer.address.trim(),
      });
      if (error) throw error;
      setNeedsCode(false);
      setIncomplete(null);
      setNotice("¡Listo! Tu código de cliente está activo. Ya puedes hacer pedidos.");
      onActivated();
    } catch (error) {
      console.error("No se pudo activar el código de cliente.", error);
      showError(activationErrors[(error as { message?: string }).message ?? ""] ?? "No se pudieron guardar tus datos. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  /** La contraseña que guardó el navegador; si no hay, queda lista para escribirla. */
  async function fillPassword() {
    const found = await askSavedPassword();
    if (found) {
      setEmail(found.id);
      setPassword(found.password);
      setErrorMessage("");
    }
    document.getElementById(found ? "account-submit" : "account-password")?.focus();
  }

  /** El botón del rostro: abre la cámara, o explica cómo activarlo la primera vez. */
  function openFace() {
    setErrorMessage("");
    setNotice("");
    const known = accounts.filter((account) => hasFace(account.email));
    const ready = known.filter((account) => account.token);
    if (ready.length > 0) return setFacing({ accounts: ready });
    setWantsFace(known.length === 0);
    setFaceHint(known.length > 0 ? "Por seguridad, escribe tu contraseña una vez más. Después podrás volver a entrar sin ella." : "Tu rostro todavía no está guardado en este dispositivo. Escribe tu usuario y tu contraseña esta vez, y enseguida lo escaneas. La próxima vez entras solo con tu rostro.");
    // En el teléfono el teclado taparía la explicación.
    if (window.matchMedia("(pointer: fine)").matches) document.getElementById(email ? "account-password" : "account-email")?.focus();
  }

  async function faceRead(capture: FaceCapture) {
    if (!facing || !supabase) return;
    setFacing(null);
    if ("saving" in facing) {
      saveFace(facing.saving, capture.descriptor);
      setRememberSession(true);
      setBusy(true);
      const { error } = await supabase.auth.signInWithPassword({ email: facing.saving, password });
      setBusy(false);
      if (error) {
        console.error("No se pudo entrar después de guardar el rostro.", error);
        return showError("Tu rostro quedó guardado, pero no se pudo entrar. Inténtalo otra vez.");
      }
      setAccounts(saveAccount({ email: facing.saving, name: "", token: "" }));
      setPassword("");
      setNotice("Sesión iniciada.");
      return;
    }
    // Solo abre la cuenta si es el rostro que se guardó en este dispositivo.
    const account = facing.accounts.find(({ email: owner }) => isFaceOf(owner, capture.descriptor));
    if (!account) return showError("Ese rostro no es el de esta cuenta. Inténtalo otra vez o entra con tu contraseña.");
    await enterWithAccount(account);
  }

  async function enterWithAccount(account: SavedAccount) {
    if (!supabase) return;
    setEmail(usernameOf(account.email) || account.email);
    setPassword("");
    setNotice("");
    setErrorMessage("");
    if (!account.token) return fillPassword();
    setBusy(true);
    try {
      setRememberSession(true);
      setRemember(true);
      const { error } = await supabase.auth.refreshSession({ refresh_token: account.token });
      if (error && (!error.status || error.status === 429 || error.status >= 500)) {
        showError("No se pudo conectar con el servicio de cuentas. Comprueba tu conexión e inténtalo de nuevo.");
        return;
      }
      // La llave sirve una sola vez; al cerrar sesión se guarda la nueva.
      setAccounts(saveAccount({ ...account, token: "" }));
      if (error) {
        showError("Por seguridad, escribe tu contraseña una vez más. Después podrás volver a entrar sin ella.");
        await fillPassword();
      }
    } catch (error) {
      console.error("No se pudo entrar con la cuenta guardada.", error);
      showError("Ocurrió un error inesperado. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    try {
      await signOutOfDevice(supabase, profile?.full_name ?? "");
    } catch (error) {
      console.error("No se pudo cerrar la sesión de Winkel.", error);
      showError("No se pudo cerrar la sesión. Inténtalo otra vez.");
      return;
    }
    setUser(null);
    setProfile(null);
    setNeedsCode(false);
    setCustomer(emptyCustomer);
    const saved = getSavedAccounts();
    setEmail(saved[0] ? usernameOf(saved[0].email) || saved[0].email : "");
    setAccounts(saved);
    setNotice("Sesión cerrada.");
    setMode("login");
  }

  const title = mode === "register"
    ? t(recovering ? "Recuperar mi cuenta" : "Crear cuenta de cliente")
    : mode === "verify"
      ? t("Verificar correo")
      : mode === "forgot"
        ? t("Restablecer contraseña")
        : mode === "new-password"
          ? t("Nueva contraseña")
          : t("Iniciar sesión");

  /** Confirmó un correo nuevo: las cuentas guardadas en este dispositivo entran ahora con ese. */
  async function emailChanged(newEmail: string) {
    const before = user?.email;
    if (before) {
      moveFace(before, newEmail);
      if (getSavedAccounts().some((account) => account.email === before)) {
        forgetAccount(before);
        saveAccount({ email: newEmail, name: profile?.full_name ?? "", token: "" });
      }
      setAccounts(getSavedAccounts());
    }
    const { error } = await supabase!.auth.refreshSession();
    if (error) console.warn("El correo cambió; la sesión lo tomará al renovarse.", error);
  }

  const signedIn = user && !choosingPassword && profile && !isStaff;
  const go = (next: AccountMode) => { setMode(next); setNotice(""); setErrorMessage(""); };

  return (
    <div className="drawer-backdrop account-backdrop">
      <button className="backdrop-dismiss" type="button" aria-label={t("Cerrar cuenta")} onClick={onClose} />
      <aside className={`cart-drawer account-drawer${signedIn ? " is-in" : ""}`} role="dialog" aria-modal="true" aria-labelledby="account-title">
        <header className="account-hero">
          <Image src="/winkel-logo-blanco.svg" alt="Winkel" width={680} height={220} />
          <button type="button" aria-label={t("Cerrar")} onClick={onClose}><Icon name="close" /></button>
          {signedIn ? (
            <div className="account-person">
              <ProfilePhoto accountId={user.id} initial={profile.full_name.trim()[0]?.toUpperCase() ?? "W"} t={t} />
              <div><small id="account-title">{t("Mi cuenta")}</small><h2>{t("Hola,")} {profile.full_name.trim().split(/\s+/)[0] || user.email}</h2></div>
            </div>
          ) : <><h2 id="account-title">{title}</h2>{mode === "login" && !user && <p>{t("Tus pedidos, tus Winky puntos y tus apartados en un solo lugar.")}</p>}</>}
        </header>
        <div className="account-body">

        {!supabase ? (
          <p className="setup-notice">
            Supabase todavía no está conectado. Completa <code>.env.local</code> con
            <code> NEXT_PUBLIC_SUPABASE_URL</code> y
            <code> NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> (o la clave anon).
            Luego reinicia el servidor. No pegues la service role key aquí.
          </p>
        ) : user && !choosingPassword ? (isStaff || !profile ? <p className="account-role">{t("Cargando…")}</p> :
          <div className="account-content">
            {notice && <p className="account-message account-success" role="status">{t(notice)}</p>}
            {needsCode && !incomplete && profile.phone_verified_at === null && <PhoneCheck account={user.id} onPassed={() => void phonePassed()} t={t} />}
            {needsCode && (incomplete || profile.phone_verified_at !== null) && (
              <form className="order-form account-form" onSubmit={activateCode}>
                <strong>{t(incomplete ? "Completa los datos que faltan para poder comprar" : "Completa tus datos para activar tu código de cliente")}</strong>
                {incomplete ? <>
                  {incomplete.includes("last_name") && <label><Must>{t("Apellido")}</Must><input required minLength={2} maxLength={60} autoComplete="family-name" value={customer.lastName} onChange={(event) => setCustomer({ ...customer, lastName: event.target.value })} /></label>}
                  <AddressFields value={customer} onChange={(change) => setCustomer({ ...customer, ...change })} t={t} missing={incomplete} />
                </> : <CustomerFields value={customer} onChange={setCustomer} t={t} missing={missing} note={phoneNote} hidePhone={Boolean(profile.phone_verified_at)} />}
                <button className="primary-button checkout-button" type="submit" disabled={busy}>{busy ? t("Un momento…") : t(incomplete ? "Guardar mis datos" : "Activar mi código")}</button>
              </form>
            )}
            {onBackToCart
              ? !needsCode && <button className="primary-button checkout-button" type="button" onClick={onBackToCart}>{t("Volver al carrito")}</button>
              : <a className="account-shop" href="#catalogo" onClick={onClose}><Icon name="bag" /><span>{t("Seguir comprando")}</span><Icon name="arrow" /></a>}
            <MyOrders t={t} />
            <MyReviews t={t} />
            <div className="account-menu">
              {!needsCode && (
                <details className="account-details" onToggle={(event) => setEditing(event.currentTarget.open)}>
                  <summary><Icon name="edit" /><span>{t("Modificar mis datos")}</span></summary>
                  {editing && <EditAccount key={user.id} onName={(fullName) => setProfile((current) => current && { ...current, full_name: fullName })} onEmail={(newEmail) => void emailChanged(newEmail)} onSaved={onActivated} t={t} />}
                </details>
              )}
              {!needsCode && (
                <details className="account-username">
                  <summary><Icon name="user" /><span>{profile.username ? <>{t("Usuario:")} <strong>{profile.username}</strong> · {t("Cambiar")}</> : t("Crear un usuario para entrar más fácil")}</span></summary>
                  <form className="order-form account-form" onSubmit={saveUsername}>
                    <label>{t(profile.username ? "Usuario nuevo" : "Usuario")}<input required {...usernameField} autoComplete="off" title={t("Letras y números, sin espacios, acentos ni ñ.")} value={username} onChange={(event) => setUsername(event.target.value)} /></label>
                    <button className="primary-button checkout-button" type="submit" disabled={busy}>{busy ? t("Un momento…") : t("Guardar usuario")}</button>
                  </form>
                </details>
              )}
              {user.email && <FaceAccess email={user.email} t={t} />}
              <button type="button" onClick={() => void signOut()}><Icon name="exit" /><span>{t("Cerrar sesión")}</span></button>
            </div>
          </div>
        ) : mode === "login" && facing ? (
          // Solo la cámara: con el formulario debajo, en el teléfono quedaba fuera de la vista.
          <section className="account-facing" ref={showCamera}><FaceCamera justLook onCapture={(capture) => void faceRead(capture)} onProblem={(text) => { setFacing(null); setWantsFace(false); showError(text); }} t={t} /><button type="button" onClick={() => { setFacing(null); setWantsFace(false); }}>{t("Volver")}</button></section>
        ) : (
          <>
            {(mode === "login" || mode === "register") && (
              <div className="account-tabs" role="group" aria-label={t("Mi cuenta")}>
                <button type="button" aria-pressed={mode === "login"} onClick={() => go("login")}>{t("Iniciar sesión")}</button>
                <button type="button" aria-pressed={mode === "register"} onClick={() => go("register")}>{t("Crear cuenta")}</button>
              </div>
            )}
            {mode === "login" && canUseFace && <button className="face-enter" type="button" disabled={busy} onClick={openFace}><FaceIcon /><span><strong>{t("Entrar con reconocimiento facial")}</strong><small>{t("Mira a la cámara y entra sin contraseña")}</small></span></button>}
            {mode === "login" && faceHint && <p className="account-message account-success face-hint" role="status">{t(faceHint)}</p>}
            {mode === "login" && accounts.length > 0 && (
              <section className="account-saved" aria-labelledby="account-saved-title">
                <h3 id="account-saved-title">{t("Elige tu cuenta")}</h3>
                <ul>
                  {accounts.map((account) => {
                    const login = usernameOf(account.email) || account.email;
                    const byFace = Boolean(account.token) && hasFace(account.email) && canReadFaces();
                    return (
                      <li key={account.email} className={account.token ? "is-ready" : undefined}>
                        <button type="button" disabled={busy} onClick={() => { if (byFace) { setErrorMessage(""); setNotice(""); setFacing({ accounts: [account] }); } else void enterWithAccount(account); }}>
                          <span className="account-initial" aria-hidden="true">{(account.name || login)[0].toUpperCase()}</span>
                          <span><strong>{account.token ? t("Entrar como {name}", { name: account.name || login }) : account.name || login}</strong>{account.name && <small>{login}</small>}<small>{t(byFace ? "Entrar con reconocimiento facial" : account.token ? "Entrar sin contraseña" : "Pide contraseña")}</small></span>
                        </button>
                        <button type="button" aria-label={t("Quitar {email} de este dispositivo", { email: login })} onClick={() => { forgetFace(account.email); setAccounts(forgetAccount(account.email)); }}>×</button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {mode === "verify" && newAccount && <PhoneCheck key={newAccount} account={newAccount} onPassed={keepPassed} onGone={registrationGone} t={t} />}
            {mode === "verify" && newAccount && <PendingEmail key={`correo-${newAccount}`} account={newAccount} email={newEmail} onChanged={(address) => { linkSentTo(address); setEmail(address); setNotice(""); }} onGone={registrationGone} onConfirmed={() => { setMode("login"); setNotice("Tu correo ya está confirmado. Inicia sesión."); }} t={t} />}
            {mode === "register" && recovering && !recovery && <PhoneRecovery key={recovering} phone={recovering} onPassed={phoneRecovered} onCancel={() => setRecovering("")} t={t} />}
            {!(mode === "register" && recovering && !recovery) && !(mode === "verify" && newAccount) && <form className="order-form account-form" onSubmit={submitAccountForm}>
              {mode === "register" && (
                <>
                  {recovery?.fresh && <p className="known-customer" role="status"><strong>{t("✓ Confirmamos que el {phone} es tuyo.", { phone: formatPhone(recovery.phone) })}</strong> {t("Ese número está en una cuenta del equipo, que sigue igual. Aquí abres tu cuenta de cliente: usa un correo distinto al de la otra.")}</p>}
                  {recovery && !recovery.fresh && <p className="known-customer" role="status"><strong>{t("✓ Confirmamos que la cuenta del {phone} es tuya.", { phone: formatPhone(recovery.phone) })}</strong> {t("Revisa tus datos, cambia lo que haga falta y pon tu correo y una contraseña nueva. Conservas tus pedidos y tus Winky puntos.")}</p>}
                  <p className="account-required"><i className="required-mark" aria-hidden="true">*</i> {t("Datos obligatorios")}</p>
                  <CustomerFields value={customer} onChange={setCustomer} t={t} missing={missing} note={recovery ? null : phoneNote} hidePhone={Boolean(recovery)} />
                  {!recovery && <label>{t("Usuario (opcional)")}<input {...usernameField} autoComplete="off" title={t("Letras y números, sin espacios, acentos ni ñ.")} value={username} onChange={(event) => setUsername(event.target.value)} /></label>}
                  {recovery?.saved.email && <p className="known-customer is-hint">{t("El correo que tenías guardado es {email}. Puedes escribir el mismo u otro.", { email: recovery.saved.email })}</p>}
                  <ClearableField id="account-email" marked label={t("Correo electrónico")} clearLabel={t("Borrar")} required type="email" autoComplete="email" value={email} onChange={setEmail} {...typedByHand} hint={hintOf("account-email")} />
                  <ClearableField id="account-confirm" marked label={t("Confirma tu correo")} clearLabel={t("Borrar")} required type="email" autoComplete="off" value={confirmEmail} onChange={setConfirmEmail} {...typedByHand} hint={hintOf("account-confirm")} />
                </>
              )}
              {mode !== "register" && (
                <ClearableField id="account-email" label={t(mode === "login" ? "Correo, teléfono o usuario" : "Correo electrónico")} clearLabel={t("Borrar")} required type={mode === "login" ? "text" : "email"} inputMode="email" autoCapitalize="none" spellCheck={false} name="email" autoComplete="username" value={email} onChange={setEmail} onClear={() => { setPassword(""); setErrorMessage(""); }} />
              )}
              {(mode === "login" || mode === "register" || mode === "new-password") && (
                <div className="account-field">
                  <label htmlFor="account-password">{mode === "login" ? t("Contraseña") : <Must>{t(mode === "new-password" ? "Nueva contraseña" : "Contraseña")}</Must>}</label>
                  <div className="account-input">
                    <Icon name="lock" />
                    <input id="account-password" name="password" required type={showPassword ? "text" : "password"} minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} {...(mode !== "login" && typedByHand)} />
                    <button type="button" aria-label={showPassword ? t("Ocultar contraseña") : t("Mostrar contraseña")} aria-pressed={showPassword} onClick={() => setShowPassword((visible) => !visible)}>
                      <Icon name={showPassword ? "hidden" : "eye"} />
                    </button>
                  </div>
                  {hintOf("account-password") && <small className="account-hint" role="status">{hintOf("account-password")}</small>}
                </div>
              )}
              {(mode === "register" || mode === "new-password") && (
                <div className="account-field">
                  <label htmlFor="account-password-again"><Must>{t("Confirma tu contraseña")}</Must></label>
                  <div className="account-input">
                    <Icon name="lock" />
                    <input id="account-password-again" required type={showPassword ? "text" : "password"} minLength={8} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} {...typedByHand} />
                  </div>
                  {hintOf("account-password-again") && <small className="account-hint" role="status">{hintOf("account-password-again")}</small>}
                </div>
              )}
              {mode === "login" && (
                <div className="account-row">
                  <label className="account-remember"><input type="checkbox" role="switch" checked={remember} onChange={(event) => setRemember(event.target.checked)} />{t("Recordar mi sesión")}</label>
                  <button type="button" onClick={() => go("forgot")}>{t("Olvidé mi contraseña")}</button>
                </div>
              )}
              {mode === "register" && (
                <fieldset className="account-consent">
                  <legend>{t("Antes de crear tu cuenta")}</legend>
                  <label><input type="checkbox" required checked={acceptsPrivacy} onChange={(event) => setAcceptsPrivacy(event.target.checked)} /><span>{t("He leído y acepto la")} <Link href="/privacidad" target="_blank">{t("Política de privacidad")}</Link>. <i className="required-mark" aria-hidden="true">*</i></span></label>
                  <label><input type="checkbox" required checked={isAdult} onChange={(event) => setIsAdult(event.target.checked)} /><span>{t("Confirmo que tengo 18 años o más.")} <i className="required-mark" aria-hidden="true">*</i></span></label>
                </fieldset>
              )}
              <button id="account-submit" className="account-submit" type="submit" disabled={busy}>
                {busy && <span className="account-spinner" aria-hidden="true" />}{busy ? t("Un momento…") : mode === "register" ? t(recovery ? "Guardar mis datos y entrar" : "Crear cuenta") : mode === "verify" ? t("Reenviar verificación") : mode === "forgot" ? t("Enviar enlace") : mode === "new-password" ? t("Guardar contraseña") : t("Entrar")}{!busy && <Icon name="arrow" />}
              </button>
            </form>}
            <div className="account-links">
              {mode === "login" && <button type="button" onClick={() => go("verify")}>{t("¿No te llegó el correo de verificación?")}</button>}
              {(mode === "verify" || mode === "forgot") && <button type="button" onClick={() => go("login")}>{t("Volver a iniciar sesión")}</button>}
              {mode === "new-password" && <button type="button" onClick={() => go("forgot")}>{t("Solicitar otro enlace")}</button>}
            </div>
            {mode === "register" && !recovering && <p className="account-footnote">{t("La cuenta solo estará disponible después de confirmar tu correo y tu WhatsApp.")}</p>}
          </>
        )}

        {errorMessage && <p key={errorMessage} className="account-message account-error" role="alert">{t(errorMessage)}</p>}
        {notice && !(user && !choosingPassword && profile && !isStaff) && <p className="account-message account-success" role="status">{t(notice)}</p>}
        <ProblemReport t={t} />
        {/* Lejos de «Cerrar sesión», para que nadie la toque por equivocación. */}
        {user && !choosingPassword && profile && !isStaff && (
          <div className="account-danger">
            <p>{t("¡Cuidado! Esto es para borrar tu cuenta.")}</p>
            <a href="/eliminar-cuenta" onPointerDown={(event) => event.currentTarget.classList.add("is-pressed")} onPointerLeave={(event) => event.currentTarget.classList.remove("is-pressed")} onPointerCancel={(event) => event.currentTarget.classList.remove("is-pressed")}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4 2.5 20h19L12 4ZM12 10v5M12 17.5v.01" /></svg>{t("Eliminar mi cuenta")}</a>
          </div>
        )}
        </div>
      </aside>
    </div>
  );
}
