import plistlib
import sys

GROUP_KEYS = ('com.apple.security.application-groups', 'keychain-access-groups')


def wallet_groups(entitlements):
    groups = [group for key in GROUP_KEYS for group in entitlements.get(key, [])]
    return sorted({group[group.index('group.'):] for group in groups if 'group.' in group and group.endswith('.keychain')})


# The profile check accepts a file that lost its group, and such a build could not read any moved wallet.
def check_wallet_keychain_groups(app_identifier, app_entitlements, extensions):
    expected = f'group.{app_identifier}.keychain'
    joined = wallet_groups(app_entitlements)
    if expected not in joined:
        raise ValueError(f'{app_identifier} is not signed with {expected}')
    foreign = [group for group in joined if group != expected]
    if foreign:
        raise ValueError(f"{app_identifier} must not join {', '.join(foreign)}")
    for name, entitlements in extensions:
        joined = wallet_groups(entitlements)
        if joined:
            raise ValueError(f"{name} must not join {', '.join(joined)}")


def load(path):
    with open(path, 'rb') as file:
        return plistlib.load(file)


def main(app_identifier, app_path, *extension_arguments):
    extensions = [(name, load(path)) for name, path in (argument.split('=', 1) for argument in extension_arguments)]
    try:
        check_wallet_keychain_groups(app_identifier, load(app_path), extensions)
    except ValueError as error:
        sys.exit(str(error))


if __name__ == '__main__':
    main(*sys.argv[1:])
