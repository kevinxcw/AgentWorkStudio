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
  const session = useSession((value: any) => value)
  const conversation = useConversation((value: any) => value)
  const shellPhase =
    conversation.activeTargets.size > 0 || (!session.blank && !session.awaitingFirstTurn) || session.running
      ? 'active'
      : session.promptAttempted
        ? 'engaging'
        : 'blank'
  const summaryBlank = useSessions((state: any) => state.byId[props.sessionId]?.blank)
  const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true
  const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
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
