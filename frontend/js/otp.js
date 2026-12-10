import { invokeEdgeFunction } from "./supabase.js";

/**
 * Controls the 6-digit segmented OTP inputs, expiry timer (5 min),
 * resend cooldown timer (45 s), and server-side send/verify Edge calls.
 */
export function createOtpController({
  boxesContainer,
  expiryEl,
  resendBtn,
  cooldownEl,
  onClearError,
}) {
  const inputs = Array.from(boxesContainer?.querySelectorAll(".otp-digit") || []);
  let expiryInterval = null;
  let cooldownInterval = null;

  function getCode() {
    return inputs.map((el) => el.value.trim()).join("");
  }

  function clearInputs() {
    inputs.forEach((el) => {
      el.value = "";
    });
    if (inputs[0]) inputs[0].focus();
  }

  function stopTimers() {
    if (expiryInterval) window.clearInterval(expiryInterval);
    if (cooldownInterval) window.clearInterval(cooldownInterval);
    expiryInterval = null;
    cooldownInterval = null;
  }

  function startTimers(expiresInSeconds = 300, cooldownSeconds = 45) {
    stopTimers();

    const expiryEndMs = Date.now() + expiresInSeconds * 1000;
    const renderExpiry = () => {
      const rem = Math.max(0, Math.ceil((expiryEndMs - Date.now()) / 1000));
      const mins = String(Math.floor(rem / 60)).padStart(2, "0");
      const secs = String(rem % 60).padStart(2, "0");
      if (expiryEl) {
        expiryEl.textContent = rem > 0 ? `${mins}:${secs}` : "Expired";
      }
      if (rem <= 0 && expiryInterval) {
        window.clearInterval(expiryInterval);
        expiryInterval = null;
      }
    };
    renderExpiry();
    expiryInterval = window.setInterval(renderExpiry, 1000);

    const cooldownEndMs = Date.now() + cooldownSeconds * 1000;
    const renderCooldown = () => {
      const rem = Math.max(0, Math.ceil((cooldownEndMs - Date.now()) / 1000));
      if (resendBtn) resendBtn.disabled = rem > 0;
      if (cooldownEl) {
        cooldownEl.textContent = rem > 0 ? `${rem}s` : "";
        if (resendBtn && rem <= 0) {
          resendBtn.textContent = "Resend OTP";
        }
      }
      if (rem <= 0 && cooldownInterval) {
        window.clearInterval(cooldownInterval);
        cooldownInterval = null;
      }
    };
    if (resendBtn && cooldownEl) {
      resendBtn.textContent = "Resend OTP (";
      resendBtn.appendChild(cooldownEl);
      resendBtn.appendChild(document.createTextNode(")"));
    }
    renderCooldown();
    cooldownInterval = window.setInterval(renderCooldown, 1000);
  }

  // Wire up intuitive 6-box keyboard & paste behavior
  inputs.forEach((input, idx) => {
    input.addEventListener("input", (e) => {
      onClearError?.();
      const digitsOnly = String(e.target.value || "").replace(/\D/g, "");
      if (digitsOnly.length > 1) {
        // Handle multi-character autofill or mobile paste
        digitsOnly.slice(0, inputs.length).split("").forEach((ch, offset) => {
          if (inputs[offset]) inputs[offset].value = ch;
        });
        const nextIdx = Math.min(digitsOnly.length, inputs.length - 1);
        inputs[nextIdx]?.focus();
        return;
      }
      input.value = digitsOnly;
      if (digitsOnly && idx < inputs.length - 1) {
        inputs[idx + 1]?.focus();
      }
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !input.value && idx > 0) {
        inputs[idx - 1].value = "";
        inputs[idx - 1].focus();
      } else if (e.key === "ArrowLeft" && idx > 0) {
        inputs[idx - 1].focus();
      } else if (e.key === "ArrowRight" && idx < inputs.length - 1) {
        inputs[idx + 1].focus();
      }
    });

    input.addEventListener("paste", (e) => {
      const pasted = e.clipboardData?.getData("text") || "";
      const digits = pasted.replace(/\D/g, "").slice(0, inputs.length);
      if (!digits) return;
      e.preventDefault();
      onClearError?.();
      digits.split("").forEach((ch, offset) => {
        if (inputs[offset]) inputs[offset].value = ch;
      });
      inputs[Math.min(digits.length, inputs.length) - 1]?.focus();
    });
  });

  async function sendOtp({ email, purpose, role = null }) {
    const payload = { email, purpose };
    if (role) payload.role = role;
    return await invokeEdgeFunction("send-otp", payload, false);
  }

  async function verifyOtp({ email, otp, purpose }) {
    return await invokeEdgeFunction("verify-otp", { email, otp, purpose }, false);
  }

  return {
    getCode,
    clearInputs,
    startTimers,
    stopTimers,
    sendOtp,
    verifyOtp,
  };
}
