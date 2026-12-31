const syntaxHighlight = require("@11ty/eleventy-plugin-syntaxhighlight")
const pluginRss = require("@11ty/eleventy-plugin-rss").default
const pillars = require("./src/data/pillars.js")

require('dotenv').config()

const archive = require('./lib/archive.js')

const isArchived = (item) => archive.isArchived(item.date, item.data.archive)

const groupByYear = (items) => {
  const groups = []

  items.forEach((item) => {
    const year = item.date.getUTCFullYear()
    const last = groups[groups.length - 1]

    if (last && last.year === year) {
      last.items.push(item)
    } else {
      groups.push({ year, items: [item] })
    }
  })

  return groups
}

module.exports = async function (config) {
  const { eleventyImageTransformPlugin } = await import('@11ty/eleventy-img')

  config.addPlugin(syntaxHighlight)
  config.addPlugin(pluginRss)

  // Every <img> in the built HTML is resized and converted to AVIF/WebP with a srcset, width and height.
  // Images that shouldn't be processed (SVG illustrations, remote Mapbox maps) carry `eleventy:ignore`.
  config.addPlugin(eleventyImageTransformPlugin, {
    formats: ['avif', 'webp', 'auto'],
    widths: [400, 800, 'auto'],
    // Filenames are content hashes, so these can be cached forever (see _headers)
    urlPath: '/img/',
    outputDir: 'public/img/',
    failOnError: true,
    // Always write real files, including under --serve, so the output never points at the dev-only /.11ty/image/ endpoint
    transformOnRequest: false,
    sharpJpegOptions: { mozjpeg: true, quality: 75 },
    sharpWebpOptions: { quality: 75 },
    sharpPngOptions: { compressionLevel: 9 },
    htmlOptions: {
      imgAttributes: {
        loading: 'lazy',
        decoding: 'async',
        // Posts are at most 728px wide (--narrow in iwader.css)
        sizes: '(min-width: 768px) 728px, 100vw',
      },
    },
  })

  // Images are lazy-loaded, but a photo near the top of a post is usually in the first screen and is
  // the largest thing on the page. Load that one straight away. Runs after the image transform.
  const EAGER_WITHIN_CHARS = 600

  config.addTransform('eager-lead-image', function (content) {
    if (!this.page.outputPath || !this.page.outputPath.endsWith('.html')) {
      return content
    }

    const start = content.indexOf('<div class="prose">')
    const image = start === -1 ? -1 : content.indexOf('<img', start)

    if (image === -1) {
      return content
    }

    const textBefore = content.slice(start, image).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    const end = content.indexOf('>', image)
    const tag = content.slice(image, end + 1)

    if (textBefore.length > EAGER_WITHIN_CHARS || !tag.includes('loading="lazy"')) {
      return content
    }

    const eager = tag.replace('loading="lazy"', 'loading="eager" fetchpriority="high"')

    return content.slice(0, image) + eager + content.slice(end + 1)
  })

  // JSON for a <script type="application/ld+json"> block. `<` is escaped so a title can't close the script tag.
  config.addFilter('jsonLd', (data) => JSON.stringify(data).replace(/</g, '\\u003c'))

  config.addFilter('dateToRfc3339', pluginRss.dateToRfc3339);

  config.addPassthroughCopy('src/assets')
  // Only copy post media, not the markdown sources or data files.
  // Pages use the processed copies in /img/; the originals are kept for feed readers, which get the raw HTML.
  config.addPassthroughCopy('src/posts/**/*.{jpg,jpeg,png,webp,gif,svg,mp4,webm}')
  config.addPassthroughCopy('src/robots.txt')
  config.addPassthroughCopy('src/_redirects')
  config.addPassthroughCopy('src/_headers')

  config.addShortcode('year', () => `${new Date().getFullYear()}`)

  config.addNunjucksShortcode('numberFormat', (number) => {
    return new Intl.NumberFormat('en-GB').format(number)
  })

  config.addNunjucksFilter('compactNumber', (number) => {
    return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(number)
  })

  config.addNunjucksFilter('seconds_to_duration', (seconds) => {
    const minutes = Math.round(seconds / 60)
    const hours = Math.floor(minutes / 60)

    if (hours > 0) {
      return `${hours}h ${minutes % 60}m`
    }

    return `${minutes}m`
  })

  config.addNunjucksFilter('meters_to_distance', (meters) => {
    const km = (meters / 1000).toFixed(2)

    return `${km}km`
  })

  // 30 April 2025
  config.addFilter('readableDate', (date) => {
    return new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  })

  // 30 Apr 2025
  config.addFilter('shortDate', (date) => {
    return new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  })

  // 30 Apr
  config.addFilter('dayMonth', (date) => {
    return new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  })

  config.addFilter('isoDate', (date) => new Date(date).toISOString().slice(0, 10))

  config.addFilter('readingTime', (html) => {
    const words = String(html || '').replace(/<pre[\s\S]*?<\/pre>/g, ' ').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length

    return `${Math.max(1, Math.round(words / 230))} min read`
  })

  // Excerpts are written in markdown, so strip links and code ticks for listings and meta tags
  config.addFilter('plainExcerpt', (text, length = 220) => {
    const plain = String(text || '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/`/g, '')
      .replace(/\s+/g, ' ')
      .trim()

    if (plain.length <= length) {
      return plain
    }

    return plain.slice(0, plain.lastIndexOf(' ', length)).replace(/[,.;:]$/, '') + '…'
  })

  config.addFilter('pillar', (slug) => pillars.find((pillar) => pillar.slug === slug))

  config.addFilter('without', (items, url) => (items || []).filter((item) => item.url !== url))

  // Every post, newest first. Used by the feeds.
  config.addCollection('posts', function (collection) {
    return collection.getFilteredByGlob('src/posts/**/**/**/*.md').reverse()
  })

  // Current writing (2018 onwards unless overridden with `archive:` in front matter)
  config.addCollection('writing', function (collection) {
    return collection.getFilteredByGlob('src/posts/**/**/**/*.md').reverse().filter((item) => !isArchived(item))
  })

  config.addCollection('writingByYear', function (collection) {
    return groupByYear(collection.getFilteredByGlob('src/posts/**/**/**/*.md').reverse().filter((item) => !isArchived(item)))
  })

  config.addCollection('archiveByYear', function (collection) {
    return groupByYear(collection.getFilteredByGlob('src/posts/**/**/**/*.md').reverse().filter(isArchived))
  })

  pillars.forEach((pillar) => {
    config.addCollection(`pillar-${pillar.slug}`, function (collection) {
      return collection.getFilteredByGlob('src/posts/**/**/**/*.md').reverse()
        .filter((item) => !isArchived(item) && item.data.pillar === pillar.slug)
    })
  })

  return {
    dir: {
      input: 'src',
      output: 'public',
      layouts: 'layouts',
      data: 'data',
    }
  }
}
