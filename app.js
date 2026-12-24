const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

const amountFormat = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 0,
});

const form = document.getElementById("emi-form");
const principalInput = document.getElementById("principal");
const rateInput = document.getElementById("rate");
const tenureInput = document.getElementById("tenure");
const tenureSuffix = document.getElementById("tenure-suffix");
const tenureToggle = document.getElementById("tenure-toggle");
const toggleButtons = tenureToggle.querySelectorAll(".toggle-btn");
const themeToggle = document.getElementById("theme-toggle");
const themeButtons = themeToggle.querySelectorAll(".toggle-btn");
const scheduleBody = document.getElementById("schedule-body");
const actionsMenu = document.getElementById("actions-menu");
const actionsTrigger = document.getElementById("actions-trigger");
const actionsDropdown = document.getElementById("actions-dropdown");
const resetPaymentsBtn = document.getElementById("reset-payments");
const clearStorageBtn = document.getElementById("clear-storage");

const emiValue = document.getElementById("emi-value");
const principalValue = document.getElementById("principal-value");
const interestValue = document.getElementById("interest-value");
const savedValue = document.getElementById("saved-value");
const totalValue = document.getElementById("total-value");
const barPrincipal = document.getElementById("bar-principal");
const barInterest = document.getElementById("bar-interest");

const STATE_KEY = "emi-calc-state";

let tenureUnit = "years";
/** @type {Record<number, number>} Custom paid amounts keyed by month number */
let paymentOverrides = {};
let lastLoanKey = null;

function loadState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveState() {
  const state = {
    principal: principalInput.value,
    rate: rateInput.value,
    tenure: tenureInput.value,
    unit: tenureUnit,
    overrides: paymentOverrides,
  };
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage is full or blocked; the calculator still works without it.
  }
}

function sanitizeOverrides(raw) {
  const clean = {};
  if (!raw || typeof raw !== "object") return clean;

  Object.entries(raw).forEach(([key, value]) => {
    const month = Number(key);
    const amount = Number(value);
    if (
      Number.isInteger(month) &&
      month > 0 &&
      Number.isFinite(amount) &&
      amount >= 0
    ) {
      clean[month] = amount;
    }
  });

  return clean;
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function parseAmount(value) {
  const digits = String(value).replace(/[^\d]/g, "");
  if (!digits) return NaN;
  return Number(digits);
}

function formatAmount(value) {
  if (!Number.isFinite(value)) return "";
  return amountFormat.format(Math.trunc(value));
}

function formatDelta(value, positiveIsGood = false) {
  const rounded = Math.round(value);
  if (!Number.isFinite(rounded) || rounded === 0) {
    return { text: "₹0", className: "delta is-zero" };
  }

  const absolute = currency.format(Math.abs(rounded));
  if (rounded < 0) {
    return {
      text: `−${absolute}`,
      className: positiveIsGood ? "delta is-bad" : "delta is-down",
    };
  }

  return {
    text: `+${absolute}`,
    className: positiveIsGood ? "delta is-good" : "delta is-up",
  };
}

function withOriginalComparison(adjustedRows, originalRows) {
  const originalByMonth = new Map(originalRows.map((row) => [row.month, row]));

  return adjustedRows.map((row) => {
    const original = originalByMonth.get(row.month);
    const originalInterest = original ? original.interest : 0;
    const originalPrincipal = original ? original.principal : 0;

    return {
      ...row,
      originalInterest,
      originalPrincipal,
      deltaInterest: row.interest - originalInterest,
      deltaPrincipal: row.principal - originalPrincipal,
    };
  });
}

function caretPositionForDigits(formatted, digitsBeforeCursor) {
  let position = 0;
  let seenDigits = 0;
  while (position < formatted.length && seenDigits < digitsBeforeCursor) {
    if (/\d/.test(formatted[position])) {
      seenDigits += 1;
    }
    position += 1;
  }
  return position;
}

function formatAmountInput(input) {
  const raw = input.value;
  const cursor = input.selectionStart ?? raw.length;
  const digitsBeforeCursor = raw.slice(0, cursor).replace(/[^\d]/g, "").length;
  const numeric = parseAmount(raw);

  if (!Number.isFinite(numeric)) {
    input.value = "";
    return { numeric: NaN, digitsBeforeCursor: 0 };
  }

  const formatted = formatAmount(numeric);
  input.value = formatted;
  const position = caretPositionForDigits(formatted, digitsBeforeCursor);
  input.setSelectionRange(position, position);

  return { numeric, digitsBeforeCursor };
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function calculateEmi(principal, annualRate, months) {
  if (principal <= 0 || months <= 0) {
    return 0;
  }

  if (annualRate === 0) {
    return principal / months;
  }

  const monthlyRate = annualRate / 12 / 100;
  const factor = Math.pow(1 + monthlyRate, months);
  return (principal * monthlyRate * factor) / (factor - 1);
}

function buildSchedule(principal, annualRate, plannedMonths, overrides) {
  const scheduledEmi = calculateEmi(principal, annualRate, plannedMonths);
  const monthlyRate = annualRate / 12 / 100;
  const rows = [];
  let balance = principal;
  let month = 1;
  const maxMonths = Math.max(plannedMonths * 3, plannedMonths + 240);

  while (balance > 0.5 && month <= maxMonths) {
    const interest = roundMoney(balance * monthlyRate);
    const payoff = roundMoney(balance + interest);
    const suggested = roundMoney(Math.min(scheduledEmi, payoff));
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, month);
    let payment = hasOverride ? roundMoney(overrides[month]) : suggested;

    if (!Number.isFinite(payment) || payment < 0) {
      payment = 0;
    }

    // Cap at full payoff so the loan can close cleanly.
    if (payment > payoff) {
      payment = payoff;
    }

    const principalPart = roundMoney(payment - interest);
    const closing = roundMoney(Math.max(0, balance - principalPart));

    rows.push({
      month,
      opening: balance,
      interest,
      payment,
      suggested,
      principal: principalPart,
      closing,
      isCustom: hasOverride && Math.abs(overrides[month] - suggested) > 0.5,
      isPayoff: closing <= 0.5,
    });

    balance = closing;
    month += 1;
  }

  return { rows, scheduledEmi };
}

function getLoanInputs() {
  const principal = parseAmount(principalInput.value);
  const rate = toNumber(rateInput.value);
  const tenure = toNumber(tenureInput.value);
  const months = tenureUnit === "years" ? tenure * 12 : tenure;

  return { principal, rate, tenure, months };
}

function renderSchedule(rows, focusMonth, focusDigitsBeforeCursor = null) {
  const fragment = document.createDocumentFragment();

  rows.forEach((row) => {
    const tr = document.createElement("tr");
    if (row.isCustom) tr.classList.add("is-custom");
    if (row.isPayoff) tr.classList.add("is-payoff");

    const interestDelta = formatDelta(row.deltaInterest);
    // Extra principal paid is good news, so it gets the positive colour.
    const principalDelta = formatDelta(row.deltaPrincipal, true);

    tr.innerHTML = `
      <td>${row.month}</td>
      <td>${currency.format(Math.round(row.opening))}</td>
      <td>
        <label class="paid-field">
          <span class="visually-hidden">Paid for month ${row.month}</span>
          <span class="paid-prefix" aria-hidden="true">₹</span>
          <input
            type="text"
            inputmode="numeric"
            autocomplete="off"
            data-month="${row.month}"
            value="${formatAmount(Math.round(row.payment))}"
          />
        </label>
      </td>
      <td>${currency.format(Math.round(row.originalInterest))}</td>
      <td class="${interestDelta.className}">${interestDelta.text}</td>
      <td>${currency.format(Math.round(row.originalPrincipal))}</td>
      <td>${currency.format(Math.round(row.principal))}</td>
      <td class="${principalDelta.className}">${principalDelta.text}</td>
      <td>${currency.format(Math.round(row.closing))}</td>
    `;

    fragment.appendChild(tr);
  });

  scheduleBody.replaceChildren(fragment);

  if (focusMonth != null) {
    const input = scheduleBody.querySelector(`input[data-month="${focusMonth}"]`);
    if (input) {
      input.focus();
      const digits =
        focusDigitsBeforeCursor == null
          ? input.value.replace(/[^\d]/g, "").length
          : focusDigitsBeforeCursor;
      const position = caretPositionForDigits(input.value, digits);
      input.setSelectionRange(position, position);
    }
  }
}

function updateResults(options = {}) {
  const {
    focusMonth = null,
    focusDigitsBeforeCursor = null,
    resetOverrides = false,
  } = options;
  const { principal, rate, tenure, months } = getLoanInputs();

  const loanKey = `${principal}|${rate}|${months}`;
  if (resetOverrides || (lastLoanKey !== null && loanKey !== lastLoanKey)) {
    paymentOverrides = {};
  }
  lastLoanKey = loanKey;
  saveState();

  if (
    !Number.isFinite(principal) ||
    !Number.isFinite(rate) ||
    !Number.isFinite(tenure) ||
    !Number.isFinite(months) ||
    principal <= 0 ||
    rate < 0 ||
    tenure <= 0 ||
    months <= 0
  ) {
    emiValue.textContent = "—";
    principalValue.textContent = "—";
    interestValue.textContent = "—";
    savedValue.textContent = "—";
    savedValue.classList.remove("is-positive");
    totalValue.textContent = "—";
    barPrincipal.style.width = "0%";
    barInterest.style.width = "0%";
    scheduleBody.replaceChildren();
    return;
  }

  const original = buildSchedule(principal, rate, months, {});
  const adjusted = buildSchedule(principal, rate, months, paymentOverrides);
  const rows = withOriginalComparison(adjusted.rows, original.rows);

  const totalPayment = rows.reduce((sum, row) => sum + row.payment, 0);
  const totalInterest = rows.reduce((sum, row) => sum + row.interest, 0);
  const originalInterest = original.rows.reduce(
    (sum, row) => sum + row.interest,
    0
  );
  const interestSaved = originalInterest - totalInterest;

  emiValue.textContent = currency.format(Math.round(adjusted.scheduledEmi));
  principalValue.textContent = currency.format(Math.round(principal));
  interestValue.textContent = currency.format(Math.round(totalInterest));
  savedValue.textContent = currency.format(Math.round(Math.max(0, interestSaved)));
  savedValue.classList.toggle("is-positive", interestSaved > 0.5);
  totalValue.textContent = currency.format(Math.round(totalPayment));

  const principalShare = totalPayment > 0 ? (principal / totalPayment) * 100 : 0;
  barPrincipal.style.width = `${principalShare}%`;
  barInterest.style.width = `${100 - principalShare}%`;

  renderSchedule(rows, focusMonth, focusDigitsBeforeCursor);
}

function setTenureUnit(unit, { keepOverrides = false } = {}) {
  tenureUnit = unit;
  tenureSuffix.textContent = unit;
  tenureInput.min = "1";
  tenureInput.max = unit === "years" ? "40" : "480";

  tenureToggle.dataset.active = unit;
  toggleButtons.forEach((button) => {
    const isActive = button.dataset.unit === unit;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });

  updateResults({ resetOverrides: !keepOverrides });
}

toggleButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setTenureUnit(button.dataset.unit);
  });
});

form.addEventListener("input", (event) => {
  if (event.target === principalInput) {
    formatAmountInput(principalInput);
  }
  updateResults({ resetOverrides: true });
});

form.addEventListener("change", () => {
  if (principalInput.value) {
    formatAmountInput(principalInput);
  }
  updateResults({ resetOverrides: true });
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  formatAmountInput(principalInput);
  updateResults({ resetOverrides: true });
});

scheduleBody.addEventListener("input", (event) => {
  const input = event.target.closest("input[data-month]");
  if (!input) return;

  const month = Number(input.dataset.month);
  if (!Number.isFinite(month)) return;

  const digits = input.value.replace(/[^\d]/g, "");

  // Allow clearing the field to type a new amount without snapping back to EMI.
  if (!digits) {
    delete paymentOverrides[month];
    input.value = "";
    saveState();
    return;
  }

  const { numeric: paid, digitsBeforeCursor } = formatAmountInput(input);
  paymentOverrides[month] = paid;
  updateResults({ focusMonth: month, focusDigitsBeforeCursor: digitsBeforeCursor });
});

scheduleBody.addEventListener("focusout", (event) => {
  const input = event.target.closest("input[data-month]");
  if (!input) return;

  const month = Number(input.dataset.month);
  if (!Number.isFinite(month)) return;

  const digits = input.value.replace(/[^\d]/g, "");
  if (!digits) {
    delete paymentOverrides[month];
    updateResults();
  }
});

function setMenuOpen(open) {
  actionsMenu.classList.toggle("is-open", open);
  actionsTrigger.setAttribute("aria-expanded", String(open));
  actionsDropdown.hidden = !open;
}

actionsTrigger.addEventListener("click", (event) => {
  event.stopPropagation();
  setMenuOpen(actionsDropdown.hidden);
});

document.addEventListener("click", (event) => {
  if (!actionsMenu.contains(event.target)) {
    setMenuOpen(false);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !actionsDropdown.hidden) {
    setMenuOpen(false);
    actionsTrigger.focus();
  }
});

resetPaymentsBtn.addEventListener("click", () => {
  paymentOverrides = {};
  updateResults();
  setMenuOpen(false);
});

clearStorageBtn.addEventListener("click", () => {
  paymentOverrides = {};
  principalInput.value = "20,00,000";
  rateInput.value = "8.5";
  tenureInput.value = "5";
  setTenureUnit("years");
  try {
    localStorage.removeItem(STATE_KEY);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
  setMenuOpen(false);
});

function setTheme(theme) {
  const valid = theme === "light" || theme === "dark" ? theme : "auto";
  document.documentElement.dataset.theme = valid;
  themeToggle.dataset.active = valid;
  themeButtons.forEach((button) => {
    const isActive = button.dataset.theme === valid;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  try {
    localStorage.setItem("emi-theme", valid);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

themeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setTheme(button.dataset.theme);
  });
});

let savedTheme = "auto";
try {
  savedTheme = localStorage.getItem("emi-theme") || "auto";
} catch {
  savedTheme = "auto";
}
setTheme(savedTheme);

const saved = loadState();
if (saved) {
  if (typeof saved.principal === "string") principalInput.value = saved.principal;
  if (typeof saved.rate === "string") rateInput.value = saved.rate;
  if (typeof saved.tenure === "string") tenureInput.value = saved.tenure;
  paymentOverrides = sanitizeOverrides(saved.overrides);
}

setTenureUnit(saved?.unit === "months" ? "months" : "years", {
  keepOverrides: true,
});
