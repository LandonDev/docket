import type { LineReach, PlaybookPage } from './page'

/** A preview, never a rule. The host rechecks the id, including its evidence, at the press. */
export interface PlaybookSuggestion {
  id: string
  source: 'standing' | 'sentence' | 'recipe' | 'review' | 'change' | 'ending' | 'effort'
  text: string
  reach: LineReach
  evidence: {
    text: string
    count: number
    days: number
    masterIds: string[]
    latestAt: number
  }
}

export interface SuggestionsResult {
  suggestions: PlaybookSuggestion[]
}

export interface SuggestionDecisionResult extends SuggestionsResult {
  page: PlaybookPage | null
}
