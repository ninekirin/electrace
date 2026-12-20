import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  build: {
    target: 'chrome140',
    chunkSizeWarningLimit: 900,
    license: { fileName: 'bundled-licenses.md' },
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'natural-earth', test: /world-atlas/ },
            { name: 'cities', test: /places\.json$/ },
            { name: 'map-vendor', test: /node_modules[\\/](?:leaflet|d3-|topojson)/ },
            { name: 'react', test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
      onLog(level, log, print) {
        // Only a client renderer is bundled here. React Server Component boundaries don't apply.
        if (
          log.code === 'MODULE_LEVEL_DIRECTIVE' &&
          log.message.includes('lucide-react') &&
          log.message.includes('use client')
        )
          return
        print(level, log)
      },
    },
  },
})
