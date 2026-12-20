import type { LineReach, PlaybookPage } from './page'

/** A preview, never a rule. Its id covers the workspace, source and text. A press checks the evidence again. */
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
