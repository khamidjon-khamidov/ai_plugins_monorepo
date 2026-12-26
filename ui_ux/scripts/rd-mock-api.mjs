#!/usr/bin/env node
/**
 * Self-contained local HTTP fixture server for Raqamli Dokon (Client + Admin) Design Board captures.
 * Serves realistic Uzbek demo data ("Ziyo Akademiyasi") with inline SVG artwork (zero external network deps).
 *
 * Usage:
 *   node rd-mock-api.mjs --port 5800
 *
 * Scenario overrides via query/cookie/header `x-rd-scenario` (or via POST /__scenario):
 *   - default: full active market (paid: true, canSell: true, admin: true, ownerId: 1)
 *   - closed-market: market with paid: false, canSell: false
 *   - empty-markets: admin /seller/markets returns [] (renders SellerWelcome)
 *   - cart-free: activeOrder has totalPrice: 0 (gift basket)
 */

import http from 'node:http';

let activeScenario = 'default';

function svgDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

function makeBannerSvg(c1, c2, shapeColor, accentStroke) {
  return svgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="800" height="450" fill="url(#bg)"/>
  <circle cx="655" cy="110" r="175" fill="${shapeColor}" fill-opacity="0.32"/>
  <circle cx="140" cy="390" r="145" fill="${shapeColor}" fill-opacity="0.22"/>
  <path d="M0 320 Q 240 250 480 310 T 800 280 L 800 450 L 0 450 Z" fill="${shapeColor}" fill-opacity="0.16"/>
  <g transform="translate(362, 162) scale(3.2)" fill="none" stroke="${accentStroke}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" opacity="0.55">
    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
  </g>
</svg>`);
}

function makeProductSvg(c1, c2, shapeFill, iconStroke, iconPath) {
  return svgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 480 480">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="480" height="480" fill="url(#g)"/>
  <circle cx="375" cy="105" r="120" fill="${shapeFill}" fill-opacity="0.38"/>
  <circle cx="95" cy="395" r="105" fill="${shapeFill}" fill-opacity="0.28"/>
  <rect x="132" y="132" width="216" height="216" rx="52" fill="#ffffff" fill-opacity="0.48"/>
  <g transform="translate(182, 182) scale(4.8)" fill="none" stroke="${iconStroke}" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" opacity="0.72">
    ${iconPath}
  </g>
</svg>`);
}

function makeReceiptSvg() {
  return svgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="420" height="580" viewBox="0 0 420 580">
  <rect width="420" height="580" rx="20" fill="#f5f3ef"/>
  <rect x="24" y="24" width="372" height="532" rx="16" fill="#ffffff" stroke="#e7e3dc" stroke-width="1.5"/>
  <circle cx="210" cy="92" r="28" fill="#eaf5ee"/>
  <path d="M198 92 l8 8 l16 -17" stroke="#3f8f5b" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="210" y="150" text-anchor="middle" font-family="system-ui, sans-serif" font-size="19" font-weight="600" fill="#334155">O'tkazma muvaffaqiyatli</text>
  <text x="210" y="194" text-anchor="middle" font-family="system-ui, sans-serif" font-size="27" font-weight="700" fill="#1e293b">250 000 so'm</text>
  <line x1="50" y1="228" x2="370" y2="228" stroke="#e7e3dc" stroke-dasharray="5 5" stroke-width="1.5"/>
  <text x="54" y="272" font-family="system-ui, sans-serif" font-size="15" fill="#94a3b8">Qabul qiluvchi</text>
  <text x="366" y="272" text-anchor="end" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#334155">MALIKA KARIMOVA</text>
  <text x="54" y="312" font-family="system-ui, sans-serif" font-size="15" fill="#94a3b8">Karta raqami</text>
  <text x="366" y="312" text-anchor="end" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#334155">9860 12** **** 4821</text>
  <text x="54" y="352" font-family="system-ui, sans-serif" font-size="15" fill="#94a3b8">Sana va vaqt</text>
  <text x="366" y="352" text-anchor="end" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#334155">24.12.2026 14:18</text>
  <text x="54" y="392" font-family="system-ui, sans-serif" font-size="15" fill="#94a3b8">Tranzaksiya ID</text>
  <text x="366" y="392" text-anchor="end" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#334155">UZ-94820174</text>
  <rect x="54" y="456" width="312" height="56" rx="12" fill="#f8f7f4"/>
  <text x="210" y="490" text-anchor="middle" font-family="system-ui, sans-serif" font-size="14" font-weight="500" fill="#64748b">Payme · Elektron kvitansiya</text>
</svg>`);
}

function makeAvatarSvg(initials, bg, fg) {
  return svgDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">
  <rect width="120" height="120" rx="60" fill="${bg}"/>
  <text x="60" y="71" text-anchor="middle" font-family="system-ui, sans-serif" font-size="40" font-weight="600" fill="${fg}">${initials}</text>
</svg>`);
}

// Soft, muted editorial surfaces that never overpower the UI typography, badges, or CTAs.
const IMG = {
  marketCover: makeBannerSvg('#efe7dc', '#dfd3c3', '#c8b69e', '#6f5c49'),
  marketCover2: makeBannerSvg('#e4ece8', '#d2e0da', '#afc5bc', '#47645a'),
  marketCover3: makeBannerSvg('#e6e9f2', '#d7ddeb', '#b6c1d9', '#4b5876'),
  catCourses: makeProductSvg('#eef1f6', '#e2e7f0', '#cfd7e6', '#5b6c88', '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>'),
  catGuides: makeProductSvg('#eaf2ef', '#dce9e4', '#c5dbd3', '#4e7266', '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>'),
  catBooks: makeProductSvg('#f5efe7', '#ebe1d3', '#dccbb6', '#826b52', '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/>'),
  catGames: makeProductSvg('#f1eef6', '#e5dff0', '#d4cbe6', '#6b5c87', '<circle cx="12" cy="12" r="9"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/>'),
  p201: makeProductSvg('#f5ece4', '#ece0d4', '#dfd0bf', '#8c694d', '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>'),
  p202: makeProductSvg('#ecf0f6', '#e1e7f0', '#cdd6e5', '#556987', '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
  p203: makeProductSvg('#ebf2ee', '#dee9e2', '#c8dbd0', '#4f7361', '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>'),
  p204: makeProductSvg('#f1eef5', '#e6e0ee', '#d5cbe2', '#6a5d82', '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>'),
  p205: makeProductSvg('#f5eded', '#ece0e0', '#dfcccc', '#8a5d5d', '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 9h6v6H9z"/>'),
  p206: makeProductSvg('#edf2f5', '#e1e9ee', '#ccd9e1', '#547082', '<path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/>'),
  p208: makeProductSvg('#f6f1e6', '#ede4d2', '#dfd1b6', '#8d7548', '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/>'),
  p209: makeProductSvg('#ebf2f0', '#dde9e5', '#c8dbd5', '#4f7368', '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/>'),
  p210: makeProductSvg('#eef0f6', '#e3e6f0', '#cfd4e5', '#5a6385', '<polygon points="5 3 19 12 5 21 5 3"/>'),
  p211: makeProductSvg('#f5eef1', '#ebe0e5', '#ddccd4', '#855c6e', '<path d="M12 21s-6-4.35-9-8.5C.5 9 2.5 4 7 4c2.4 0 4 1.5 5 3 1-1.5 2.6-3 5-3 4.5 0 6.5 5 4 8.5-3 4.15-9 8.5-9 8.5z"/>'),
  receipt: makeReceiptSvg(),
  avatar1: makeAvatarSvg('D', '#e4ebf5', '#425b80'),
  avatar2: makeAvatarSvg('M', '#e2efea', '#3c6e5c'),
  avatar3: makeAvatarSvg('S', '#ece6f5', '#5e4b82'),
  avatar4: makeAvatarSvg('N', '#f4eae1', '#855a3b'),
};

const NOW = Date.now();
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

function buildData() {
  const isClosed = activeScenario === 'closed-market';
  const isFreeCart = activeScenario === 'cart-free';

  const market = {
    id: 1001,
    title: 'Ziyo Akademiyasi',
    description:
      "Bolalar tarbiyasi, o'qish odatlari va ota-onalar uchun **amaliy onlayn kurslar** hamda qo'llanmalar do'koni.\n\nHar bir kursda *amaliy vazifalar* va yopiq Telegram guruhida ustozlar ko'magi mavjud.",
    currency: 'UZS',
    contactTelegramLink: 'https://t.me/ziyo_akademiyasi_admin',
    cardDetails: {
      cardType: 'HUMO',
      cardHolderName: 'MALIKA KARIMOVA',
      cardNumber: '9860120145894821',
    },
    ownerTelegramChannelLink: 'https://t.me/ziyo_akademiyasi',
    image: IMG.marketCover,
    ownerId: 1,
    ownerUsername: 'malika_ziyo',
    canSell: !isClosed,
    paid: !isClosed,
    paidUntil: isClosed ? '2026-11-30' : '2027-02-28',
    marketLinkButtonLabel: "Ziyo Akademiyasi · Do'kon",
    tags: ['PUBLIC'],
    createdAt: NOW - 180 * DAY,
    updatedAt: NOW - 2 * HOUR,
  };

  const categories = [
    { id: 101, name: 'Onlayn kurslar', image: IMG.catCourses },
    { id: 102, name: "PDF qo'llanmalar", image: IMG.catGuides },
    { id: 103, name: 'Bosma kitoblar', image: IMG.catBooks },
    { id: 104, name: "O'yin kartalari", image: IMG.catGames },
  ];

  // Prices are in tiyin (1 so'm = 100 tiyin), matching backend/client/admin formatters
  const products = [
    {
      id: 201,
      title: "30 kunlik o'qish odati kursi",
      productInfoLink: 'https://t.me/ziyo_akademiyasi/124',
      mainImage: IMG.p201,
      images: [IMG.p201, IMG.catCourses],
      description:
        "Farzandingizda **30 kun ichida** telefon o'rniga kitob o'qish odatini shakllantirish bo'yicha amaliy onlayn kurs.\n\n**Kurs tarkibi:**\n- 18 ta qisqa video dars\n- Har kungi amaliy mashq va o'yinlar\n- Yopiq Telegram kanalga cheksiz kirish",
      productType: 'ADD_TO_CHANNEL',
      productSourceLink: '-1002145981234',
      price: 19000000,
      discountPrice: 13000000,
      discountEndsAt: NOW + 13 * HOUR,
      salesEndsAt: NOW + 9 * DAY,
      marketProductCategoryIds: [101],
      onSale: true,
      instantAccess: true,
      options: [
        {
          id: 501,
          title: 'Tarif',
          options: [
            { id: 5011, title: 'Standart', price: 0, discountPrice: 0, description: 'Barcha video darslar va cheklistlar' },
            { id: 5012, title: 'Kurator bilan', price: 6000000, discountPrice: 5000000, description: 'Shaxsiy fikr-mulohaza va haftalik savol-javob' },
          ],
        },
      ],
    },
    {
      id: 202,
      title: "Farzand bilan sog'lom muloqot kursi",
      productInfoLink: 'https://t.me/ziyo_akademiyasi/130',
      mainImage: IMG.p202,
      images: [IMG.p202],
      description:
        "Baqirmasdan, jazolamasdan va ishonch orqali tarbiya qilish usullari. **4–12 yoshli** bolalar ota-onalari uchun.",
      productType: 'ADD_TO_CHANNEL',
      productSourceLink: '-1002145981235',
      price: 24000000,
      discountPrice: 16500000,
      discountEndsAt: NOW + 32 * HOUR,
      salesEndsAt: null,
      marketProductCategoryIds: [101],
      onSale: true,
      instantAccess: true,
      options: [],
    },
    {
      id: 203,
      title: "Boshlang'ich ingliz tili mashq daftari",
      productInfoLink: '',
      mainImage: IMG.p203,
      images: [IMG.p203, IMG.catBooks],
      description:
        "Rangli illyustratsiyali, qalin qog'ozli **120 betlik** mashq daftari. O'zbekiston bo'ylab yetkazib beriladi.",
      productType: 'PHYSICAL',
      productSourceLink: '',
      price: 9500000,
      discountPrice: 6500000,
      discountEndsAt: NOW + 4 * DAY,
      salesEndsAt: null,
      marketProductCategoryIds: [103],
      onSale: true,
      instantAccess: false,
      options: [
        {
          id: 502,
          title: 'Yosh toifasi',
          options: [
            { id: 5021, title: '5-7 yosh', price: 0, discountPrice: 0 },
            { id: 5022, title: '8-10 yosh', price: 1000000, discountPrice: 0 },
          ],
        },
      ],
    },
    {
      id: 204,
      title: "Montessori uy mashg'ulotlari (0-6 yosh)",
      productInfoLink: '',
      mainImage: IMG.p204,
      images: [IMG.p204],
      description:
        "Uyda oddiy buyumlar bilan o'tkaziladigan **60 ta rivojlantiruvchi mashg'ulot** PDF to'plami.",
      productType: 'FILE',
      productSourceLink: 'stored_file_montessori_pdf',
      price: 8800000,
      discountPrice: 0,
      discountEndsAt: null,
      salesEndsAt: null,
      marketProductCategoryIds: [102],
      onSale: true,
      instantAccess: false,
      options: [],
    },
    {
      id: 205,
      title: "Mantiqiy fikrlash o'yin kartalari (50 ta)",
      productInfoLink: '',
      mainImage: IMG.p205,
      images: [IMG.p205],
      description:
        "Laminatsiya qilingan mustahkam kartochkalar to'plami. Sayohat va uyda o'ynash uchun qulay qutida.",
      productType: 'PHYSICAL',
      productSourceLink: '',
      price: 11500000,
      discountPrice: 0,
      discountEndsAt: null,
      salesEndsAt: null,
      marketProductCategoryIds: [104],
      onSale: true,
      instantAccess: false,
      options: [],
    },
    {
      id: 206,
      title: "Oila kutubxonasi kitoblar ro'yxati",
      productInfoLink: '',
      mainImage: IMG.p206,
      images: [IMG.p206],
      description:
        "Yoshga qarab saralangan 150 ta eng sara bolalar kitoblari va ularni muhokama qilish savollari.",
      productType: 'FILE',
      productSourceLink: 'stored_file_library_pdf',
      price: 4500000,
      discountPrice: 0,
      discountEndsAt: null,
      salesEndsAt: null,
      marketProductCategoryIds: [102],
      onSale: true,
      instantAccess: false,
      options: [],
    },
    {
      id: 208,
      title: "30 kunlik o'qish cheklisti (PDF)",
      productInfoLink: '',
      mainImage: IMG.p208,
      images: [IMG.p208],
      description:
        "Chop etib devorga osish uchun rangli **30 kunlik kuzatuv jadvali**. Har bir o'qilgan kunga yulduzcha yopishtiring!",
      productType: 'FILE',
      productSourceLink: 'stored_file_checklist_gift',
      price: 0,
      discountPrice: 0,
      discountEndsAt: null,
      salesEndsAt: null,
      marketProductCategoryIds: [102],
      onSale: true,
      instantAccess: false,
      options: [],
    },
    {
      id: 209,
      title: "Uy sharoitida 20 ta mantiqiy o'yin",
      productInfoLink: '',
      mainImage: IMG.p209,
      images: [IMG.p209],
      description:
        "Ekransiz kechqurunlar uchun ota-ona va bola birga o'ynaydigan 20 ta tayyor o'yin ssenariysi.",
      productType: 'FILE',
      productSourceLink: 'stored_file_games_gift',
      price: 0,
      discountPrice: 0,
      discountEndsAt: null,
      salesEndsAt: null,
      marketProductCategoryIds: [104],
      onSale: true,
      instantAccess: false,
      options: [],
    },
    {
      id: 210,
      title: "Bepul tanishuv vebinari: Diqqatni jamlash",
      productInfoLink: '',
      mainImage: IMG.p210,
      images: [IMG.p210],
      description:
        "Bolalarda diqqat tarqoqligi sabablari va uy sharoitida yordam berishning 5 ta amaliy usuli.",
      productType: 'ADD_TO_CHANNEL',
      productSourceLink: '-1002145981239',
      price: 0,
      discountPrice: 0,
      discountEndsAt: null,
      salesEndsAt: null,
      marketProductCategoryIds: [101],
      onSale: true,
      instantAccess: true,
      options: [],
    },
    {
      id: 211,
      title: "Uxlashdan oldingi 10 ta audio ertak",
      productInfoLink: '',
      mainImage: IMG.p211,
      images: [IMG.p211],
      description:
        "Bola tinch uxlashi va so'z boyligi oshishi uchun maxsus yozilgan mehrli ertaklar to'plami.",
      productType: 'FILE',
      productSourceLink: 'stored_file_tales_gift',
      price: 0,
      discountPrice: 0,
      discountEndsAt: null,
      salesEndsAt: null,
      marketProductCategoryIds: [102],
      onSale: true,
      instantAccess: false,
      options: [],
    },
    {
      id: 212,
      title: "Yozgi ta'til reja daftari (2025)",
      productInfoLink: '',
      mainImage: IMG.catBooks,
      images: [IMG.catBooks],
      description: "Arxivlangan mavsumiy mahsulot.",
      productType: 'FILE',
      productSourceLink: 'stored_file_summer',
      price: 5500000,
      discountPrice: 0,
      discountEndsAt: null,
      salesEndsAt: null,
      marketProductCategoryIds: [102],
      onSale: false,
      instantAccess: false,
      options: [],
    },
  ];

  const combos = [
    {
      id: 301,
      title: "Ota-ona to'plami",
      price: 25000000,
      active: true,
      endsAt: NOW + 3 * DAY,
      items: [
        { productId: 202, quantity: 1 },
        { productId: 201, quantity: 1 },
      ],
      separateTotal: 29500000,
      saving: 4500000,
      available: true,
      createdAt: NOW - 14 * DAY,
    },
    {
      id: 302,
      title: "Kitobxon bola to'plami",
      price: 34000000,
      active: true,
      endsAt: NOW + 6 * DAY,
      items: [
        { productId: 201, quantity: 1 },
        { productId: 203, quantity: 1 },
        { productId: 206, quantity: 1 },
      ],
      separateTotal: 42000000,
      saving: 8000000,
      available: true,
      createdAt: NOW - 10 * DAY,
    },
  ];

  const activeCartOrder = isFreeCart
    ? {
        orderId: 8802,
        totalPrice: 0,
        createdAt: NOW - 15 * 60 * 1000,
        productIds: [208, 209],
        productNames: ["30 kunlik o'qish cheklisti (PDF)", "Uy sharoitida 20 ta mantiqiy o'yin"],
        productCounts: [1, 1],
        productPrices: [0, 0],
        productOptionIds: [[], []],
        productOptionNames: [[], []],
        lineDiscounts: [0, 0],
        appliedCombos: [],
        orderStatus: 'WAITING_FOR_PAYMENT',
      }
    : {
        orderId: 8801,
        totalPrice: 31500000,
        createdAt: NOW - 20 * 60 * 1000,
        productIds: [201, 202, 203],
        productNames: [
          "30 kunlik o'qish odati kursi",
          "Farzand bilan sog'lom muloqot kursi",
          "Boshlang'ich ingliz tili mashq daftari",
        ],
        productCounts: [1, 1, 1],
        productPrices: [13000000, 16500000, 6500000],
        productOptionIds: [[5011], [], [5021]],
        productOptionNames: [['Standart'], [], ['5-7 yosh']],
        lineDiscounts: [2000000, 2500000, 0],
        appliedCombos: [{ comboId: 301, title: "Ota-ona to'plami", times: 1, saving: 4500000 }],
        orderStatus: 'WAITING_FOR_PAYMENT',
      };

  const customerUser = {
    id: 1,
    firstName: 'Dilnoza',
    lastName: 'Rustamova',
    telegramUsername: 'dilnoza_r',
    language: 'uz',
    role: 'CUSTOMER',
    photoUrl: IMG.avatar1,
    address: {
      fullName: 'Dilnoza Rustamova',
      region: 'Toshkent shahri',
      city: 'Yunusobod tumani',
      neighborhood: 'Bodamzor MFY',
      streetAddress: "Amir Temur shoh ko'chasi, 42-uy, 18-xonadon",
      phone: '901234567',
    },
  };

  // Client orders (active + history)
  const clientActiveOrders = [
    {
      orderId: 9001,
      totalPrice: 25000000,
      createdAt: NOW - 4 * HOUR,
      paidAt: NOW - 3 * HOUR,
      productIds: [201, 202],
      productNames: ["30 kunlik o'qish odati kursi", "Farzand bilan sog'lom muloqot kursi"],
      productCounts: [1, 1],
      productPrices: [13000000, 16500000],
      productOptionNames: [['Standart'], []],
      lineDiscounts: [2000000, 2500000],
      appliedCombos: [{ comboId: 301, title: "Ota-ona to'plami", times: 1, saving: 4500000 }],
      deliveredProducts: ['https://t.me/+ZiyoCourseLink201', 'https://t.me/+ZiyoCourseLink202'],
      orderStatus: 'WAITING_FOR_PAYMENT_CONFIRMATION',
      earlyAccessAt: NOW - 3 * HOUR,
      messageFromCustomer: "Payme orqali to'ladim, rahmat!",
      receiptImageLink: IMG.receipt,
    },
    {
      orderId: 9002,
      totalPrice: 8800000,
      createdAt: NOW - 28 * HOUR,
      paidAt: NOW - 26 * HOUR,
      productIds: [204],
      productNames: ["Montessori uy mashg'ulotlari (0-6 yosh)"],
      productCounts: [1],
      productPrices: [8800000],
      productOptionNames: [[]],
      deliveredProducts: ['stored_file_montessori_pdf'],
      orderStatus: 'SHIPPED',
      messageFromSeller: "Xaridingiz uchun rahmat! PDF qo'llanmani bot orqali yuklab oling.",
      receiptImageLink: IMG.receipt,
    },
    {
      orderId: 9003,
      totalPrice: 6500000,
      createdAt: NOW - 48 * HOUR,
      paidAt: NOW - 46 * HOUR,
      productIds: [203],
      productNames: ["Boshlang'ich ingliz tili mashq daftari"],
      productCounts: [1],
      productPrices: [6500000],
      productOptionNames: [['5-7 yosh']],
      deliveredProducts: [''],
      orderStatus: 'WAITING_FOR_REPAYMENT',
      messageFromSeller: "Chek rasmi xira chiqibdi, iltimos aniqroq rasm yuboring.",
      receiptImageLink: IMG.receipt,
      receiverFullName: 'Dilnoza Rustamova',
      receiverAddress: "Toshkent shahri, Yunusobod tumani, Amir Temur 42-uy",
      receiverPhoneNumber: '+998 90 123 45 67',
    },
  ];

  const clientHistoryOrders = [
    {
      orderId: 8950,
      totalPrice: 13000000,
      createdAt: NOW - 12 * DAY,
      paidAt: NOW - 12 * DAY,
      productIds: [201, 208],
      productNames: ["30 kunlik o'qish odati kursi", "30 kunlik o'qish cheklisti (PDF)"],
      productCounts: [1, 1],
      productPrices: [13000000, 0],
      productOptionNames: [['Standart'], []],
      deliveredProducts: ['https://t.me/+ZiyoCourseLink201', 'stored_file_checklist_gift'],
      orderStatus: 'COMPLETED',
      messageFromSeller: 'Kursga xush kelibsiz!',
    },
  ];

  const clientOrderProducts = products.map((p) => ({
    id: p.id,
    mainImage: p.mainImage,
    images: p.images,
    productType: p.productType,
  }));

  // Admin active orders
  const adminActiveOrders = [
    {
      order: {
        orderId: 9001,
        receiptImageLink: IMG.receipt,
        totalPrice: 25000000,
        createdAt: NOW - 4 * HOUR,
        calculatedAt: NOW - 4 * HOUR,
        paidAt: NOW - 3 * HOUR,
        productIds: [201, 202],
        productNames: ["30 kunlik o'qish odati kursi", "Farzand bilan sog'lom muloqot kursi"],
        productPrices: [13000000, 16500000],
        deliveredProducts: ['https://t.me/+ZiyoCourseLink201', 'https://t.me/+ZiyoCourseLink202'],
        productCounts: [1, 1],
        orderStatus: 'WAITING_FOR_PAYMENT_CONFIRMATION',
        messageFromSeller: '',
        messageFromCustomer: "Payme orqali to'ladim, tekshirib bering",
        receiverFullName: '',
        receiverAddress: '',
        receiverPhoneNumber: '',
        onlineOrderSendingRetried: false,
        productOptionIds: [[5011], []],
        productOptionNames: [['Standart'], []],
        lineDiscounts: [2000000, 2500000],
        appliedCombos: [{ comboId: 301, title: "Ota-ona to'plami", times: 1, saving: 4500000 }],
        testOrder: false,
        earlyAccessAt: NOW - 3 * HOUR,
      },
      user: {
        id: 501234,
        firstName: 'Dilnoza',
        lastName: 'Rustamova',
        telegramUsername: 'dilnoza_r',
        language: 'uz',
        address: { city: 'Toshkent', street: 'Yunusobod, 42-uy' },
        role: 'CUSTOMER',
        photoUrl: IMG.avatar1,
      },
      courseAccess: [
        {
          line: 0,
          productName: "30 kunlik o'qish odati kursi",
          link: 'https://t.me/+ZiyoCourseLink201',
          revoked: false,
          joiner: {
            userId: 501234,
            name: 'Dilnoza Rustamova',
            firstName: 'Dilnoza',
            lastName: 'Rustamova',
            username: 'dilnoza_r',
            photoUrl: IMG.avatar1,
            buyer: true,
            joinedAt: NOW - 2 * HOUR,
          },
        },
        {
          line: 1,
          productName: "Farzand bilan sog'lom muloqot kursi",
          link: 'https://t.me/+ZiyoCourseLink202',
          revoked: false,
          joiner: null,
        },
      ],
    },
    {
      order: {
        orderId: 9004,
        receiptImageLink: IMG.receipt,
        totalPrice: 18000000,
        createdAt: NOW - 6 * HOUR,
        calculatedAt: NOW - 6 * HOUR,
        paidAt: NOW - 5 * HOUR,
        productIds: [203, 205],
        productNames: ["Boshlang'ich ingliz tili mashq daftari", "Mantiqiy fikrlash o'yin kartalari (50 ta)"],
        productPrices: [6500000, 11500000],
        deliveredProducts: ['', ''],
        productCounts: [1, 1],
        orderStatus: 'WAITING_FOR_SHIPMENT',
        messageFromSeller: "To'lov tasdiqlandi, ertaga kuryer orqali chiqaramiz",
        messageFromCustomer: 'Kechqurun 18:00 dan keyin olib kelsangiz',
        receiverFullName: 'Madina Sobirova',
        receiverAddress: "Toshkent shahri, Chilonzor 7-kvartal, 14-uy",
        receiverPhoneNumber: '+998 93 555 21 09',
        onlineOrderSendingRetried: false,
        productOptionIds: [[5021], []],
        productOptionNames: [['5-7 yosh'], []],
        lineDiscounts: null,
        appliedCombos: null,
        testOrder: false,
        earlyAccessAt: null,
      },
      user: {
        id: 502345,
        firstName: 'Madina',
        lastName: 'Sobirova',
        telegramUsername: 'madina_s',
        language: 'uz',
        address: { city: 'Toshkent', street: 'Chilonzor 7-kvartal' },
        role: 'CUSTOMER',
        photoUrl: IMG.avatar2,
      },
    },
    {
      order: {
        orderId: 9003,
        receiptImageLink: IMG.receipt,
        totalPrice: 6500000,
        createdAt: NOW - 48 * HOUR,
        calculatedAt: NOW - 48 * HOUR,
        paidAt: NOW - 46 * HOUR,
        productIds: [203],
        productNames: ["Boshlang'ich ingliz tili mashq daftari"],
        productPrices: [6500000],
        deliveredProducts: [''],
        productCounts: [1],
        orderStatus: 'WAITING_FOR_REPAYMENT',
        messageFromSeller: 'Chek rasmi xira chiqibdi, qayta yuboring',
        messageFromCustomer: '',
        receiverFullName: 'Sardor Alimov',
        receiverAddress: 'Samarqand shahri, Registon 12',
        receiverPhoneNumber: '+998 91 444 88 11',
        onlineOrderSendingRetried: false,
        productOptionIds: [[5021]],
        productOptionNames: [['5-7 yosh']],
        lineDiscounts: null,
        appliedCombos: null,
        testOrder: false,
        earlyAccessAt: null,
      },
      user: {
        id: 503456,
        firstName: 'Sardor',
        lastName: 'Alimov',
        telegramUsername: 'sardor_a',
        language: 'uz',
        address: { city: 'Samarqand', street: 'Registon 12' },
        role: 'CUSTOMER',
        photoUrl: IMG.avatar3,
      },
    },
  ];

  // Stats fixtures
  const revenueTrendPoints = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(NOW - (13 - i) * DAY);
    const iso = d.toISOString().slice(0, 10);
    const revs = [420, 680, 310, 890, 1120, 740, 560, 1340, 980, 1210, 850, 1460, 1090, 1620];
    const counts = [2, 4, 2, 5, 6, 4, 3, 7, 5, 6, 4, 8, 6, 9];
    return { date: iso, orderCount: counts[i], unitsSold: counts[i] + 1, revenue: revs[i] * 100000 };
  });

  const visitorPoints = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(NOW - (13 - i) * DAY);
    const iso = d.toISOString().slice(0, 10);
    const vals = [34, 48, 41, 63, 79, 55, 49, 88, 72, 95, 68, 112, 91, 126];
    return { date: iso, uniqueVisitors: vals[i] };
  });

  const salesStats = {
    year: 2026,
    availableYears: [2025, 2026],
    updatedAt: NOW - 5 * HOUR,
    products: [
      { productId: 201, productName: "30 kunlik o'qish odati kursi", unitsSold: 64, revenue: 832000000, status: 'ACTIVE' },
      { productId: 202, productName: "Farzand bilan sog'lom muloqot kursi", unitsSold: 41, revenue: 676500000, status: 'ACTIVE' },
      { productId: 203, productName: "Boshlang'ich ingliz tili mashq daftari", unitsSold: 53, revenue: 344500000, status: 'ACTIVE' },
      { productId: 204, productName: "Montessori uy mashg'ulotlari (0-6 yosh)", unitsSold: 38, revenue: 334400000, status: 'ACTIVE' },
      { productId: 205, productName: "Mantiqiy fikrlash o'yin kartalari (50 ta)", unitsSold: 22, revenue: 253000000, status: 'ACTIVE' },
      { productId: 212, productName: "Yozgi ta'til reja daftari (2025)", unitsSold: 19, revenue: 104500000, status: 'ARCHIVED' },
    ],
    monthly: [
      { yearMonth: '2026-07', orderCount: 18, revenue: 248000000 },
      { yearMonth: '2026-08', orderCount: 24, revenue: 342000000 },
      { yearMonth: '2026-09', orderCount: 31, revenue: 465000000 },
      { yearMonth: '2026-10', orderCount: 28, revenue: 412000000 },
      { yearMonth: '2026-11', orderCount: 36, revenue: 548000000 },
      { yearMonth: '2026-12', orderCount: 44, revenue: 682000000 },
    ],
  };

  const recentSales = [
    { orderId: 9012, products: "1x 30 kunlik o'qish odati kursi, 1x Sog'lom muloqot kursi", revenue: 25000000, paidAt: NOW - 2 * HOUR, testOrder: false },
    { orderId: 9011, products: "1x Boshlang'ich ingliz tili mashq daftari", revenue: 6500000, paidAt: NOW - 5 * HOUR, testOrder: false },
    { orderId: 9010, products: "1x Montessori uy mashg'ulotlari (0-6 yosh)", revenue: 8800000, paidAt: NOW - 9 * HOUR, testOrder: false },
    { orderId: 9009, products: "1x 30 kunlik o'qish odati kursi", revenue: 13000000, paidAt: NOW - 1 * DAY, testOrder: false },
    { orderId: 9008, products: "2x Mantiqiy fikrlash o'yin kartalari (50 ta)", revenue: 23000000, paidAt: NOW - 2 * DAY, testOrder: false },
    { orderId: 9007, products: "1x Kitobxon bola to'plami", revenue: 34000000, paidAt: NOW - 3 * DAY, testOrder: false },
    { orderId: 9006, products: "1x Oila kutubxonasi kitoblar ro'yxati", revenue: 4500000, paidAt: NOW - 4 * DAY, testOrder: true },
  ];

  const adminOrderStats = {
    counts: {
      inCart: 7,
      awaitingConfirmation: 2,
      awaitingRepayment: 1,
      awaitingShipment: 1,
      delivered: 3,
      oldestAwaitingConfirmationAt: NOW - 3 * HOUR,
      paid30d: 44,
      revenue30d: 682000000,
    },
    openOrders: [
      {
        orderId: 9001,
        status: 'WAITING_FOR_PAYMENT_CONFIRMATION',
        products: "1x 30 kunlik o'qish odati kursi, 1x Sog'lom muloqot kursi",
        totalPrice: 25000000,
        paidAt: NOW - 3 * HOUR,
        updatedAt: NOW - 3 * HOUR,
        customer: { id: 501234, firstName: 'Dilnoza', lastName: 'Rustamova', username: 'dilnoza_r', photoUrl: IMG.avatar1 },
      },
      {
        orderId: 9004,
        status: 'WAITING_FOR_SHIPMENT',
        products: "1x Ingliz tili mashq daftari, 1x Mantiqiy o'yin kartalari",
        totalPrice: 18000000,
        paidAt: NOW - 5 * HOUR,
        updatedAt: NOW - 4 * HOUR,
        customer: { id: 502345, firstName: 'Madina', lastName: 'Sobirova', username: 'madina_s', photoUrl: IMG.avatar2 },
      },
      {
        orderId: 9003,
        status: 'WAITING_FOR_REPAYMENT',
        products: "1x Boshlang'ich ingliz tili mashq daftari",
        totalPrice: 6500000,
        paidAt: NOW - 46 * HOUR,
        updatedAt: NOW - 24 * HOUR,
        customer: { id: 503456, firstName: 'Sardor', lastName: 'Alimov', username: 'sardor_a', photoUrl: IMG.avatar3 },
      },
    ],
    recentFinishedOrders: [
      {
        orderId: 9012,
        status: 'COMPLETED',
        products: "1x Ota-ona to'plami",
        totalPrice: 25000000,
        paidAt: NOW - 1 * DAY,
        updatedAt: NOW - 18 * HOUR,
        customer: { id: 504567, firstName: 'Nilufar', lastName: 'Toshmatova', username: 'nilufar_t', photoUrl: IMG.avatar4 },
      },
      {
        orderId: 9010,
        status: 'SHIPPED',
        products: "1x Montessori uy mashg'ulotlari (0-6 yosh)",
        totalPrice: 8800000,
        paidAt: NOW - 2 * DAY,
        updatedAt: NOW - 1 * DAY,
        customer: { id: 501234, firstName: 'Dilnoza', lastName: 'Rustamova', username: 'dilnoza_r', photoUrl: IMG.avatar1 },
      },
    ],
  };

  const feePricing = {
    setupFeeSom: 300000,
    monthlyFeeSom: 150000,
    salesThresholdSom: 5000000,
    cardNumber: '8600 0417 2901 8842',
    cardHolder: 'KHAMIDJON KHAMIDOV',
    prepayOptions: [
      { months: 3, discountPercent: 10, feeSom: 405000 },
      { months: 6, discountPercent: 15, feeSom: 765000 },
      { months: 12, discountPercent: 25, feeSom: 1350000 },
    ],
    prepayValidMonths: 24,
  };

  const feeStatus = {
    setUp: true,
    paid: true,
    paidUntil: '2027-02-28',
    debtSom: 0,
    debtDueDate: null,
    debtDaysLeft: 0,
    currentMonth: {
      month: '2026-12-01',
      salesSom: 6820000,
      thresholdSom: 5000000,
      feeSom: 150000,
      dueDate: '2027-01-31',
    },
    prepaid: { monthsLeft: 2, validUntil: '2028-06-30' },
    charges: [
      { month: '2026-11-01', salesSom: 5480000, thresholdSom: 5000000, feeSom: 150000, status: 'PREPAID', dueDate: '2026-12-31' },
      { month: '2026-10-01', salesSom: 4120000, thresholdSom: 5000000, feeSom: 0, status: 'FREE', dueDate: '2026-11-30' },
      { month: '2026-09-01', salesSom: 6150000, thresholdSom: 5000000, feeSom: 150000, status: 'PAID', dueDate: '2026-10-31' },
      { month: '2026-08-01', salesSom: 3420000, thresholdSom: 5000000, feeSom: 0, status: 'FREE', dueDate: '2026-09-30' },
    ],
    pending: null,
    lastRejected: null,
    pricing: feePricing,
  };

  const adminPaymentsOverview = {
    pending: [
      {
        id: 701,
        marketId: 1033,
        marketTitle: 'Huzur Kitoblari',
        seller: 'Azizbek Normatov',
        sellerUsername: 'azizbek_huzur',
        kind: 'PREPAY',
        months: 6,
        monthsLeft: null,
        validUntil: null,
        feeSom: 765000,
        receiptImageLink: IMG.receipt,
        status: 'PENDING',
        rejectReason: null,
        charges: [],
        marketPaidUntil: '2026-12-31',
        marketOpen: true,
        createdAt: NOW - 2 * HOUR,
        decidedAt: null,
      },
      {
        id: 702,
        marketId: 1040,
        marketTitle: 'Yangi Bilim Kurslari',
        seller: 'Oydin Xolmatova',
        sellerUsername: 'oydin_edu',
        kind: 'SETUP',
        months: 1,
        monthsLeft: null,
        validUntil: null,
        feeSom: 450000,
        receiptImageLink: IMG.receipt,
        status: 'PENDING',
        rejectReason: null,
        charges: [],
        marketPaidUntil: null,
        marketOpen: false,
        createdAt: NOW - 5 * HOUR,
        decidedAt: null,
      },
    ],
    debtors: [
      {
        marketId: 1014,
        marketTitle: 'Bolalar Dunyosi',
        seller: 'Kamola Saidova',
        sellerUsername: 'kamola_kids',
        debtSom: 150000,
        months: 1,
        dueDate: '2026-12-31',
        overdue: false,
      },
    ],
    recent: [
      {
        id: 699,
        marketId: 1001,
        marketTitle: 'Ziyo Akademiyasi',
        seller: 'Malika Karimova',
        sellerUsername: 'malika_ziyo',
        kind: 'PREPAY',
        months: 3,
        monthsLeft: 2,
        validUntil: '2028-06-30',
        feeSom: 405000,
        receiptImageLink: IMG.receipt,
        status: 'APPROVED',
        rejectReason: null,
        charges: [],
        marketPaidUntil: '2027-02-28',
        marketOpen: true,
        createdAt: NOW - 15 * DAY,
        decidedAt: NOW - 15 * DAY + HOUR,
      },
    ],
    pricing: feePricing,
  };

  const marketList = activeScenario === 'empty-markets'
    ? []
    : [
        market,
        {
          ...market,
          id: 1033,
          title: 'Huzur Kitoblari',
          description: "Oila va shaxsiy rivojlanish bo'yicha saralangan kitoblar do'koni.",
          image: IMG.marketCover2,
          ownerId: 2,
          ownerUsername: 'azizbek_huzur',
          tags: ['PUBLIC'],
        },
        {
          ...market,
          id: 1014,
          title: 'Bolalar Dunyosi',
          description: "Mantiqiy o'yinlar va rivojlantiruvchi kartochkalar.",
          image: IMG.marketCover3,
          ownerId: 3,
          ownerUsername: 'kamola_kids',
          canSell: false,
          paid: false,
          paidUntil: '2026-11-30',
          tags: ['UNPAID'],
        },
      ];

  const marketsHome = {
    visitedMarkets: [
      {
        id: 1001,
        title: 'Ziyo Akademiyasi',
        description: "Bolalar tarbiyasi, o'qish odatlari va ota-onalar uchun amaliy onlayn kurslar hamda qo'llanmalar do'koni.",
        image: IMG.marketCover,
        tags: ['PUBLIC'],
      },
      {
        id: 1033,
        title: 'Huzur Kitoblari',
        description: "Oila, ruhiyat va shaxsiy rivojlanish uchun saralangan bosma hamda elektron kitoblar.",
        image: IMG.marketCover2,
        tags: ['PUBLIC'],
      },
    ],
    otherMarkets: [
      {
        id: 1014,
        title: 'Bolalar Dunyosi',
        description: "0-10 yoshli bolalar uchun Montessori o'yinchoqlari, mashq daftarlari va mantiqiy kartalar.",
        image: IMG.marketCover3,
        tags: ['PUBLIC'],
      },
    ],
    tagsEnabled: true,
  };

  const marketChannels = {
    channels: [
      {
        id: 11,
        chatId: -1001982341234,
        chatRef: '@ziyo_akademiyasi',
        title: 'Ziyo Akademiyasi · Rasmiy kanal',
        chatType: 'channel',
        buttonStatus: 'READY',
        checkedAt: new Date(NOW - HOUR).toISOString(),
      },
      {
        id: 12,
        chatId: -1001982341235,
        chatRef: '@ziyo_onalar_guruhi',
        title: 'Ziyo Onalar Hamjamiyati',
        chatType: 'supergroup',
        buttonStatus: 'BOT_CANNOT_EDIT_POSTS',
        checkedAt: new Date(NOW - 2 * HOUR).toISOString(),
      },
    ],
    suggestions: [
      {
        chatId: -1001982349999,
        title: 'Ziyo Yangiliklar',
        chatType: 'channel',
        username: 'ziyo_yangiliklar',
      },
    ],
  };

  const courseChats = {
    chats: [
      {
        chatRef: '-1002145981234',
        chatId: -1002145981234,
        title: "30 kunlik o'qish odati · Yopiq kurs",
        chatType: 'channel',
        username: null,
        status: 'READY',
        checkedAt: new Date(NOW - HOUR).toISOString(),
        addedByMe: true,
        courseIds: [201],
      },
      {
        chatRef: '-1002145981235',
        chatId: -1002145981235,
        title: "Sog'lom muloqot · Kurs kanali",
        chatType: 'channel',
        username: null,
        status: 'READY',
        checkedAt: new Date(NOW - 2 * HOUR).toISOString(),
        addedByMe: true,
        courseIds: [202],
      },
    ],
  };

  const orderConfirmMessages = {
    messages: [
      "Xaridingiz uchun rahmat! Kurs kanaliga kirish havolasini yuqorida bosib qo'shilishingiz mumkin.",
      "To'lovingiz tasdiqlandi! Buyurtmangiz ertaga kuryer orqali yetkazib beriladi.",
      "Rahmat! PDF qo'llanmalarni bot chatidan yuklab olishingiz mumkin.",
    ],
  };

  return {
    market,
    categories,
    products,
    combos,
    activeCartOrder,
    customerUser,
    clientActiveOrders,
    clientHistoryOrders,
    clientOrderProducts,
    adminActiveOrders,
    revenueTrendPoints,
    visitorPoints,
    salesStats,
    recentSales,
    adminOrderStats,
    feePricing,
    feeStatus,
    adminPaymentsOverview,
    marketList,
    marketsHome,
    marketChannels,
    courseChats,
    orderConfirmMessages,
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': '*',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(raw);
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    });
    return res.end();
  }

  const urlObj = new URL(req.url, 'http://127.0.0.1');
  const pathname = urlObj.pathname;

  if (pathname === '/__scenario' && req.method === 'POST') {
    const body = await readBody(req);
    activeScenario = (body && body.scenario) || 'default';
    return sendJson(res, 200, { scenario: activeScenario });
  }
  if (pathname === '/__health') {
    return sendJson(res, 200, { ok: true, scenario: activeScenario });
  }

  const d = buildData();

  // ---------------- Client endpoints ----------------
  if (pathname === '/api/v1/simplified/login' && req.method === 'POST') {
    const body = await readBody(req);
    const marketId = body?.marketId ?? null;
    if (!marketId) {
      return sendJson(res, 200, {
        token: 'rd-mock-client-token',
        user: d.customerUser,
        market: null,
        products: [],
        categories: [],
        activeOrder: null,
        canManage: true,
      });
    }
    return sendJson(res, 200, {
      token: 'rd-mock-client-token',
      user: d.customerUser,
      market: d.market,
      products: d.products.filter((p) => p.onSale),
      categories: d.categories,
      activeOrder: d.market.canSell ? d.activeCartOrder : null,
      canManage: true,
    });
  }

  if (pathname === '/api/v1/markets/home') {
    return sendJson(res, 200, d.marketsHome);
  }
  if (pathname === '/api/v1/combo/list') {
    return sendJson(res, 200, d.combos);
  }
  if (/^\/api\/v1\/combo\/(\d+)$/.test(pathname)) {
    const id = Number(pathname.split('/').pop());
    const found = d.combos.find((c) => c.id === id) || d.combos[0];
    return sendJson(res, 200, found);
  }
  if (pathname === '/api/v1/order/unpaid') {
    return sendJson(res, 200, d.activeCartOrder);
  }
  if (pathname === '/api/v1/order/active') {
    return sendJson(res, 200, { orders: d.clientActiveOrders, products: d.clientOrderProducts });
  }
  if (pathname === '/api/v1/order/history') {
    return sendJson(res, 200, { orders: d.clientHistoryOrders, products: d.clientOrderProducts });
  }
  if (pathname.startsWith('/api/v1/order/addProduct') || pathname.startsWith('/api/v1/order/removeProduct') || pathname.startsWith('/api/v1/order/addCombo')) {
    return sendJson(res, 200, d.activeCartOrder);
  }
  if (pathname === '/api/v1/saveUserAddress') {
    return sendJson(res, 200, d.customerUser.address);
  }

  // ---------------- Admin endpoints ----------------
  if (pathname === '/api/v1/login' && req.method === 'POST') {
    return sendJson(res, 200, {
      token: 'rd-mock-admin-token',
      user: {
        id: 1,
        firstName: 'Malika',
        lastName: 'Karimova',
        telegramUserName: 'malika_ziyo',
        language: 'uz',
        address: 'Toshkent',
        role: 'SELLER',
      },
      market: d.marketList[0] || null,
    });
  }

  if (pathname === '/api/v1/seller/markets') {
    return sendJson(res, 200, {
      markets: d.marketList,
      admin: activeScenario !== 'empty-markets',
    });
  }

  if (pathname === '/api/v1/seller/getProductsV2') {
    return sendJson(res, 200, {
      products: d.products.map((p, i) => ({
        product: p,
        createdAt: NOW - (30 - i) * DAY,
        productSourceLink: p.productSourceLink || '',
      })),
      marketProductCategories: d.categories,
    });
  }

  if (pathname === '/api/v1/seller/combo/list') {
    return sendJson(res, 200, d.combos);
  }
  if (pathname === '/api/v1/seller/getActiveOrders') {
    return sendJson(res, 200, d.adminActiveOrders);
  }
  if (/^\/api\/v1\/seller\/getOrder\/(\d+)$/.test(pathname)) {
    const id = Number(pathname.split('/').pop());
    const found = d.adminActiveOrders.find((o) => o.order.orderId === id) || d.adminActiveOrders[0];
    return sendJson(res, 200, found);
  }
  if (pathname === '/api/v1/seller/getSalesStats') {
    return sendJson(res, 200, d.salesStats);
  }
  if (pathname === '/api/v1/seller/getRevenueTrend') {
    const productId = urlObj.searchParams.get('productId') ? Number(urlObj.searchParams.get('productId')) : null;
    const range = urlObj.searchParams.get('range') || 'LAST_1_MONTH';
    return sendJson(res, 200, {
      range,
      bucketUnit: 'day',
      productId,
      points: d.revenueTrendPoints,
    });
  }
  if (pathname === '/api/v1/seller/getRecentSales') {
    return sendJson(res, 200, d.recentSales);
  }
  if (pathname === '/api/v1/seller/getVisitorStats') {
    const range = urlObj.searchParams.get('range') || 'LAST_1_MONTH';
    return sendJson(res, 200, {
      range,
      points: d.visitorPoints,
      totalUniqueVisitors: 642,
      trackingSince: null,
    });
  }
  if (pathname === '/api/v1/seller/adminOrderStats') {
    return sendJson(res, 200, d.adminOrderStats);
  }
  if (pathname === '/api/v1/seller/subscription') {
    return sendJson(res, 200, d.feeStatus);
  }
  if (pathname === '/api/v1/seller/admin/marketPayments') {
    return sendJson(res, 200, d.adminPaymentsOverview);
  }
  if (pathname === '/api/v1/seller/marketFeePricing') {
    return sendJson(res, 200, d.feePricing);
  }
  if (pathname === '/api/v1/seller/marketChannels') {
    return sendJson(res, 200, d.marketChannels);
  }
  if (pathname === '/api/v1/seller/courseChats') {
    return sendJson(res, 200, d.courseChats);
  }
  if (pathname === '/api/v1/seller/orderConfirmMessages') {
    return sendJson(res, 200, d.orderConfirmMessages);
  }

  console.error(`[rd-mock-api] Unhandled: ${req.method} ${pathname}`);
  return sendJson(res, 200, {});
});

const portIdx = process.argv.indexOf('--port');
const PORT = portIdx >= 0 ? Number(process.argv[portIdx + 1]) : 5800;

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[rd-mock-api] Listening on http://127.0.0.1:${PORT}`);
});
