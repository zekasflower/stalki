import { computed, onBeforeUnmount, ref, watch } from 'vue'

const tidy = text => text.trim().replace(/\s+/g, ' ')

/*
 * The search field with the dates keeps every tab to the tweets with its
 * words. `search` is the field and `words` what the feeds go by, which are
 * the address's (`address`, from useFeedAddress): they go there a little after
 * the typing stops, or at once on Enter, so a word isn't looked up letter by
 * letter.
 */
export function useFeedSearch(address) {
  const words = computed(() => tidy(address.search.value))
  const search = ref(words.value)

  let settling = null

  /** Takes the field as it stands. */
  function searchNow() {
    clearTimeout(settling)

    const text = tidy(search.value)
    if (text !== words.value) address.set({ search: text })
  }

  watch(search, () => {
    clearTimeout(settling)
    settling = setTimeout(searchNow, 800)
  })

  /** Puts the field back to the words the address has. */
  function reset() {
    clearTimeout(settling)
    search.value = words.value
  }

  // Back, say, or a link, brings other words. Ones that came from the field
  // leave it as it was typed.
  watch(words, () => { if (tidy(search.value) !== words.value) reset() })

  onBeforeUnmount(() => clearTimeout(settling))

  return { search, words, searchNow, reset }
}
