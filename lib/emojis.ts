/** El menú de emojis de Publicación. Todos se ven en WhatsApp. */
const groups: [string, string][] = [
  ["Ventas", "🔥 ✨ 💥 ⭐ 🌟 💫 ⚡ 🆕 🆓 🔝 💯 ✅ ☑️ ‼️ ❗ ⚠️ 🚨 📢 📣 🔔 📌 📍 🏷️ 🛍️ 🛒 🎁 📦 🚚 🚛 ✈️ 💰 💵 💲 🤑 💸 💳 📈 📉 ⏰ ⏳ 📅 🏪 🏬 🤝 👉🏼 👇🏼 👈🏼 👆🏼"],
  ["Fiestas y temporadas", "🎄 🎅🏼 🤶🏼 🦌 ⛄ ❄️ 🕯️ 🎉 🎊 🥳 🎆 🎇 🧨 🥂 🍾 👑 🐪 💘 💌 🌹 🇩🇴 🇭🇹 🕊️ ✝️ 🐣 👩‍👧 👨‍👦 🎓 🎒 📚 ✏️ 🎃 👻 🦇 🕸️ 🍬 🎂 🎈"],
  ["Corazones", "❤️ 🧡 💛 💚 💙 🩵 💜 🩷 🤎 🖤 🩶 🤍 💖 💗 💓 💞 💕 💝 💟 ❣️ ❤️‍🔥 💋"],
  ["Caras y manos", "😍 🥰 😘 🤩 😎 😁 😃 😄 😊 😇 😉 😋 😱 😮 🤗 🤭 🤫 🤔 😜 😂 🥹 😻 👏🏼 🙌🏼 🙏🏼 👍🏼 👌🏼 ✌🏼 🤞🏼 💪🏼 🫶🏼 👋🏼 💅🏼 👩🏼‍💻 💃🏼 🕺🏼"],
  ["Ropa y belleza", "👗 👚 👕 👖 🩳 👙 🩱 🩲 👔 🧥 🧦 🧤 🧣 👠 👡 👢 👟 🥾 🩴 👜 👛 👝 🧳 👒 🧢 🕶️ 👓 💍 💎 📿 ⌚ 💄 🧴 🪞 💇🏼‍♀️ 👶🏼 🍼 🧸"],
  ["Hogar y cocina", "🏠 🏡 🛋️ 🛏️ 🪑 🚪 🪟 🚿 🛁 🚽 🧻 🧼 🧽 🧹 🧺 🪣 💡 🔦 🖼️ 🏺 🪴 🍳 🥘 🍲 🍽️ 🍴 🥄 🔪 🥣 ☕ 🍵 🥤 🧊 🫖 🧂 🔌 🔋 📱 💻 📺 🎧 🔊 📷 🎮 🧰 🔧 🔨 🔒 🔑"],
  ["Naturaleza y comida", "☀️ 🌈 🌊 🏖️ 🌴 🌵 🌺 🌸 🌷 🌻 🌼 💐 🍀 🌿 🍁 🌙 🦋 🐝 🐞 🐶 🐱 🐰 🐻 🐼 🦁 🦄 🍓 🍒 🍑 🍍 🥭 🍉 🍋 🍎 🍇 🥑 🍕 🍔 🍰 🧁 🍫 🍭 🍦"],
  ["Transporte y deportes", "🏍️ 🛵 🚲 🚗 🚙 🚕 🛻 🚌 ⛽ ⚽ 🏀 ⚾ 🏐 🎾 🏋🏼 🥊 🎯 🎲 🎸 🎺 🥁 🎤 🎵 🎶 🏆 🥇 🏅"],
  ["Formas", "🔴 🟠 🟡 🟢 🔵 🟣 🟤 ⚫ ⚪ 🟥 🟧 🟨 🟩 🟦 🟪 ⬛ ⬜ 🔶 🔷 🔸 🔹 🔺 🔻 💠 ➡️ ⬅️ ⬇️ ⬆️ ⏬ ♻️"],
];
export const emojiGroups = groups.map(([name, emojis]) => ({ name, emojis: emojis.split(" ") }));
