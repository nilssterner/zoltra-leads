/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // Zoltras färgsystem. slate ersätts av en navytonad neutralskala (900 = primär mörk färg),
        // så att hela appen får samma ton utan att varje komponent skrivs om. Kontrasten mot vitt är
        // minst lika hög som Tailwinds standard (500 och mörkare klarar 4,5:1).
        slate: {
          50: '#F6F7F9',
          100: '#EDEFF3',
          200: '#DDE1E8',
          300: '#C3C9D4',
          400: '#8F98AA',
          500: '#5D687D',
          600: '#475167',
          700: '#333C50',
          800: '#1B2335',
          900: '#0E1424',
          950: '#080C17',
        },
        // Länkar, fokusringar och förloppsstaplar: dämpad kobolt som passar navy
        blue: {
          50: '#EFF3FE',
          100: '#DDE6FC',
          200: '#BCCDF8',
          300: '#8FABF2',
          400: '#5D83E6',
          500: '#3B62D6',
          600: '#2D4DBB',
          700: '#253F98',
          800: '#21367A',
          900: '#1F3064',
        },
        // Accent: varm korall, används sparsamt (markeringar, rekommenderad plan, små detaljer)
        accent: {
          50: '#FFF4F1',
          100: '#FFE4DD',
          200: '#FFC9BB',
          400: '#F5856D',
          500: '#EB6449',
          600: '#D44B30',
          700: '#B13A23',
        },
      },
      boxShadow: {
        card: '0 1px 2px rgba(14, 20, 36, 0.04), 0 1px 3px rgba(14, 20, 36, 0.05)',
        raised: '0 1px 2px rgba(14, 20, 36, 0.05), 0 8px 24px -10px rgba(14, 20, 36, 0.16)',
        elevated: '0 1px 2px rgba(14, 20, 36, 0.05), 0 24px 48px -20px rgba(14, 20, 36, 0.25)',
      },
    },
  },
  plugins: [],
}
