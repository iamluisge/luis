"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { User } from "@supabase/supabase-js";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type AccountMode = "login" | "register" | "forgot" | "new-password";
type Profile = { full_name: string; role: "customer" | "seller" | "admin" };

type AccountPanelProps = {
  open: boolean;
  onClose: () => void;
  onOpen: () => void;
};

const roleLabels = {
  customer: "Cliente",
  seller: "Vendedora",
  admin: "Administradora",
} as const;

export default function AccountPanel({ open, onClose, onOpen }: AccountPanelProps) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [mode, setMode] = useState<AccountMode>("login");
  const [email, setEmail] = useState("");
  const [confirmEmail, setConfirmEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [sellerName, setSellerName] = useState("");
  const [sellerEmail, setSellerEmail] = useState("");
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const supabase = getSupabaseBrowserClient();

  useEffect(() => {
    if (!supabase) return;

    let active = true;
    const loadProfile = async (accountId: string) => {
      const { data, error } = await supabase
        .from("profiles")
        .select("full_name, role")
        .eq("id", accountId)
        .maybeSingle();
      if (error) {
        console.error("No se pudo cargar el perfil de Winkel.", error);
        return;
      }
      if (active) setProfile(data as Profile | null);
    };

    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        console.error("No se pudo recuperar la sesión de Winkel.", error);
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
      if (event === "SIGNED_IN" && session?.user.email_confirmed_at) {
        setNotice("Tu correo está verificado y ya iniciaste sesión.");
        setErrorMessage("");
      }
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, [onClose, onOpen, supabase]);

  useEffect(() => {
    if (open) {
      setNotice("");
      setErrorMessage("");
    }
  }, [open]);

  if (!open) return null;

  function showError(message: string) {
    setNotice("");
    setErrorMessage(message);
  }

  async function submitAccountForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");

    try {
      const normalizedEmail = email.trim().toLowerCase();
      if (mode === "register") {
        if (normalizedEmail !== confirmEmail.trim().toLowerCase()) {
          showError("Los correos no coinciden. Verifícalos e inténtalo otra vez.");
          return;
        }
        const normalizedPhone = phone.replace(/\D/g, "");
        if (normalizedPhone.length < 8 || normalizedPhone.length > 15) {
          showError("Escribe un número de teléfono válido con código de país.");
          return;
        }
        if (password.length < 8) {
          showError("La contraseña debe tener al menos 8 caracteres.");
          return;
        }

        const { data, error } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/?account=verified`,
            data: { full_name: name.trim(), phone: phone.trim() },
          },
        });
        if (error) {
          const lowerMessage = error.message.toLowerCase();
          if (
            lowerMessage.includes("phone") ||
            lowerMessage.includes("23505") ||
            lowerMessage.includes("database error saving new user")
          ) {
            showError("Ese número de teléfono ya está registrado. Inicia sesión si ya tienes una cuenta.");
          } else if (lowerMessage.includes("already registered")) {
            setMode("login");
            showError("Ese correo ya tiene una cuenta. Inicia sesión.");
          } else {
            showError(error.message);
          }
          return;
        }

        if (data.user?.identities?.length === 0) {
          setMode("login");
          showError("Ese correo ya tiene una cuenta. Inicia sesión.");
          return;
        }

        if (data.session && !data.user?.email_confirmed_at) {
          const { error: signOutError } = await supabase.auth.signOut();
          if (signOutError) {
            console.error("No se pudo cerrar una sesión no verificada.", signOutError);
          }
        }
        setNotice("Te enviamos un enlace de verificación. Confirma tu correo para poder iniciar sesión; el enlace vence en 5 minutos.");
        return;
      }

      if (mode === "login") {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });
        if (error) {
          const message = error.message.toLowerCase().includes("email not confirmed")
            ? "Primero verifica tu correo desde el enlace que enviamos. Si venció, puedes registrarte de nuevo."
            : "No pudimos iniciar sesión. Revisa tu correo y contraseña.";
          showError(message);
          return;
        }
        if (!data.user.email_confirmed_at) {
          const { error: signOutError } = await supabase.auth.signOut();
          if (signOutError) console.error("No se pudo cerrar la sesión no verificada.", signOutError);
          showError("Debes verificar tu correo antes de iniciar sesión.");
          return;
        }
        setNotice("Sesión iniciada.");
        return;
      }

      if (mode === "forgot") {
        const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
          redirectTo: `${window.location.origin}/?account=recovery`,
        });
        if (error) {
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

  async function inviteSeller(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !user) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session) {
        showError("Inicia sesión otra vez para continuar.");
        return;
      }
      const response = await fetch("/api/admin/invite-seller", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: JSON.stringify({ name: sellerName, email: sellerEmail }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message =
          typeof result === "object" && result !== null && "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "No se pudo enviar la invitación.";
        showError(message);
        return;
      }
      setSellerName("");
      setSellerEmail("");
      setNotice("Invitación enviada. La vendedora recibirá el acceso en su correo.");
    } catch (error) {
      console.error("Falló la invitación de una vendedora.", error);
      showError("No se pudo enviar la invitación. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error("No se pudo cerrar la sesión de Winkel.", error);
      showError("No se pudo cerrar la sesión. Inténtalo otra vez.");
      return;
    }
    setNotice("Sesión cerrada.");
    setMode("login");
  }

  const title = mode === "register"
    ? "Crear cuenta de cliente"
    : mode === "forgot"
      ? "Restablecer contraseña"
      : mode === "new-password"
        ? "Nueva contraseña"
        : "Iniciar sesión";

  return (
    <div className="drawer-backdrop account-backdrop">
      <button className="backdrop-dismiss" type="button" aria-label="Cerrar cuenta" onClick={onClose} />
      <aside className="cart-drawer account-drawer" role="dialog" aria-modal="true" aria-labelledby="account-title">
        <div className="drawer-heading">
          <div><span className="eyebrow">WINKEL</span><h2 id="account-title">{user ? "Mi cuenta" : title}</h2></div>
          <button className="close-button" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
        </div>

        {!supabase ? (
          <p className="setup-notice">
            Supabase todavía no está conectado. Completa <code>.env.local</code> con
            <code> NEXT_PUBLIC_SUPABASE_URL</code> y
            <code> NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> (o la clave anon).
            Luego reinicia el servidor. No pegues la service role key aquí.
          </p>
        ) : user ? (
          <div className="account-content">
            <p className="account-welcome">Hola, <strong>{profile?.full_name || user.email}</strong></p>
            <p className="account-role">Tipo de cuenta: <strong>{profile ? roleLabels[profile.role] : "Cargando…"}</strong></p>
            {profile?.role === "admin" && (
              <form className="order-form seller-invite-form" onSubmit={inviteSeller}>
                <h3>Crear cuenta de vendedora</h3>
                <label>Nombre completo<input required minLength={2} maxLength={100} value={sellerName} onChange={(event) => setSellerName(event.target.value)} /></label>
                <label>Correo electrónico<input required type="email" autoComplete="email" value={sellerEmail} onChange={(event) => setSellerEmail(event.target.value)} /></label>
                <button className="primary-button checkout-button" type="submit" disabled={busy}>{busy ? "Enviando…" : "Enviar invitación"}</button>
              </form>
            )}
            {profile?.role === "seller" && <p className="account-role">Ya puedes usar tu cuenta de vendedora.</p>}
            <button className="account-secondary" type="button" onClick={() => void signOut()}>Cerrar sesión</button>
          </div>
        ) : (
          <>
            <form className="order-form account-form" onSubmit={submitAccountForm}>
              {mode === "register" && (
                <>
                  <label>Nombre completo<input required minLength={2} maxLength={100} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} /></label>
                  <label>Correo electrónico<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
                  <label>Confirma tu correo<input required type="email" autoComplete="email" value={confirmEmail} onChange={(event) => setConfirmEmail(event.target.value)} /></label>
                  <label>Teléfono<input required type="tel" autoComplete="tel" placeholder="+1 809 555 1234" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
                </>
              )}
              {mode !== "register" && (
                <label>Correo electrónico<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
              )}
              {(mode === "login" || mode === "register" || mode === "new-password") && (
                <label>{mode === "new-password" ? "Nueva contraseña" : "Contraseña"}<input required type="password" minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
              )}
              <button className="primary-button checkout-button" type="submit" disabled={busy}>
                {busy ? "Un momento…" : mode === "register" ? "Crear cuenta" : mode === "forgot" ? "Enviar enlace" : mode === "new-password" ? "Guardar contraseña" : "Iniciar sesión"}
              </button>
            </form>
            <div className="account-links">
              {mode === "login" && <>
                <button type="button" onClick={() => { setMode("forgot"); setNotice(""); setErrorMessage(""); }}>Olvidé mi contraseña</button>
                <button type="button" onClick={() => { setMode("register"); setNotice(""); setErrorMessage(""); }}>Crear cuenta de cliente</button>
              </>}
              {mode !== "login" && mode !== "new-password" && <button type="button" onClick={() => { setMode("login"); setNotice(""); setErrorMessage(""); }}>Volver a iniciar sesión</button>}
              {mode === "new-password" && <button type="button" onClick={() => { setMode("forgot"); setNotice(""); setErrorMessage(""); }}>Solicitar otro enlace</button>}
              {mode === "register" && <button type="button" onClick={() => { setMode("login"); setNotice(""); setErrorMessage(""); }}>¿Ya tienes cuenta? Inicia sesión</button>}
            </div>
            {mode === "register" && <p className="account-footnote">La cuenta solo estará disponible después de verificar tu correo.</p>}
          </>
        )}

        {errorMessage && <p className="account-message account-error" role="alert">{errorMessage}</p>}
        {notice && <p className="account-message account-success" role="status">{notice}</p>}
      </aside>
    </div>
  );
}
