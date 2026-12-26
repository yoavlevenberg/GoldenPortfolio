/** The palette is a banker's lamp: green glass, brass, paper-white ink. */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        felt: '#10201C',
        panel: '#182C27',
        raised: '#213A33',
        line: '#33504699',
        ink: '#F0EFE6',
        ink2: '#A8BBB3',
        brass: '#E0BC5A',
        up: '#5FD3C4',
        down: '#FF9E7D',
        info: '#8DBBEA',
      },
      fontFamily: {
        sans: ['"IBM Plex Sans Hebrew"', 'system-ui', 'sans-serif'],
        display: ['"Frank Ruhl Libre Variable"', 'serif'],
      },
    },
  },
};
