/**
 * The Session conversation surface used inside a workbench window.
 *
 * This mirrors the public composition DSH's own embedded chat uses:
 * `conversation.content` in its documented `embedded` variant. It is a real
 * DSH transcript and composer bound to the window's own SessionProvider, not a
 * copy of chat markup.
 */
function FixedChatConversationView(props: any) {
  return <>{props.renderSlot('conversation.session', { view: 'chat' })}</>
}

export function SessionConversationView(props: any) {
  const { useSession, useConversation, useSessions, renderFactorySlot, openWorkspace } = props
  // Select only the phase inputs. Whole-session snapshots change for every
  // streamed token and would recreate the entire DSH transcript tree even
  // while its shell (hero/active/engaging) is unchanged.
  const conversationActive = useConversation(
    (value: any) => (value?.activeTargets?.size ?? 0) > 0,
  )
  const sessionPhase = useSession((session: any) => {
    if (session.running || (!session.blank && !session.awaitingFirstTurn)) return 'active'
    return session.promptAttempted ? 'engaging' : 'blank'
  })
  const openState = useSession((session: any) => session.openState)
  const shellPhase = conversationActive ? 'active' : sessionPhase
  const summaryBlank = useSessions((state: any) => state.byId[props.sessionId]?.blank)
  const settling = shellPhase === 'blank' && openState === 'loading' && summaryBlank !== true
  const hero = shellPhase === 'blank' && (openState === 'open' || summaryBlank === true)
  return (
    <div className="aws-session-surface" data-testid="workbench-session-surface">
      {renderFactorySlot(
        'conversation.content',
        {
          variant: 'embedded',
          phase: settling ? 'settling' : hero ? 'hero' : 'active',
          hero,
          onWorkspaceSelected: openWorkspace,
        },
        { slots: { views: FixedChatConversationView } },
      )}
    </div>
  )
}
