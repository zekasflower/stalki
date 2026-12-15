// The guides: pages that answer what people search for, each with the lookup
// field in it. One file each in content/guides, named as its address is, so a
// new file there is a new page (scripts/guides.js reads and checks them).
const files = import.meta.glob('/content/guides/*.yml', { eager: true, import: 'default' })

export const guides = Object.values(files).sort((a, b) => a.order - b.order)

export function guideFor(slug) {
  return guides.find(guide => guide.slug === slug) ?? null
}

// The ones a guide leads on to. A name no guide has stops the build, when
// the page is written out (scripts/prerender.js).
export function relatedTo(guide) {
  return guide.related.map((slug) => {
    const related = guideFor(slug)
    if (!related) throw new Error(`content/guides/${guide.slug}.yml: no guide called ${slug} to lead on to`)

    return related
  })
}
