with open('components/account/account-settings-workspace.tsx', 'r', encoding='utf-8') as f:
    content = f.read()

with open('exact_section.txt', 'r', encoding='utf-8') as f:
    old = f.read().rstrip()

new = """function SecuritySection({
  email,
  recoveryEmail,
  recoveryEmailVerifiedAt,
}: {
  email?: string | null;
  recoveryEmail?: string | null;
  recoveryEmailVerifiedAt?: string | null;
}) {
  const [passwordOpen, setPasswordOpen] = useState(false);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-sm font-semibold text-foreground">Privacy & Security</h2>
        <p className="mt-0.5 text-xs text-muted">
          Manage your password, sessions, and account recovery.
        </p>
      </div>

      <div className="space-y-3">
        {/* Password */}
        <SecurityCard
          icon={<KeyIcon />}
          title="Change password"
          description="Update your password securely. A verification link will be sent to your current email address before the new password takes effect."
          action={
            !passwordOpen ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setPasswordOpen(true)}
              >
                Change password
                <ArrowIcon />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPasswordOpen(false)}
              >
                Cancel
              </Button>
            )
          }
        >
          {passwordOpen ? (
            <div className="border-t border-edge-soft px-4 py-4 sm:px-5">
              <ChangePasswordForm email={email} />
            </div>
          ) : null}
        </SecurityCard>

        {/* Sessions */}
        <SecurityCard
          icon={<DevicesIcon />}
          title="Active sessions"
          description="Sign out of all other devices. This device stays signed in."
          action={<SignOutOtherSessionsButton />}
        />

        {/* Recovery email */}
        <SecurityCard
          icon={<MailIcon />}
          title="Recovery email"
          description="Connect a recovery email to help recover your account if access to your primary email is lost."
        >
          <div className="border-t border-edge-soft px-4 py-4 sm:px-5">
            <RecoveryEmailForm
              primaryEmail={email}
              verifiedEmail={recoveryEmail}
              verifiedAt={recoveryEmailVerifiedAt}
            />
          </div>
        </SecurityCard>
      </div>
    </div>
  );
}"""

if old in content:
    content = content.replace(old, new)
    with open('components/account/account-settings-workspace.tsx', 'w', encoding='utf-8') as f:
        f.write(content)
    print('SUCCESS: Replaced SecuritySection')
else:
    print('FAILED: Old string not found')
    print(f"Old length: {len(old)}")
    print(f"Old starts with: {old[:50]!r}")
    print(f"Old ends with: {old[-50]!r}")