#!/usr/bin/env bash
# No login followed the change of the login and firewall rules: both go back to how the provider left them.
set -u
rm -f /etc/ssh/sshd_config.d/00-box-baseline.conf
systemctl reload ssh || systemctl restart ssh
ufw --force disable
rm -f /var/lib/docket-worker/done/10-access.sh /var/lib/docket-worker/done/20-firewall.sh
logger -t docket-worker 'the login and firewall rules went back: no login followed the change'
