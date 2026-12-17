// Compile in the proof clone. The system C ABI handles sandbox_check's
// variadic name argument on both Intel and Apple Silicon.
#include <dlfcn.h>
#include <mach/mach.h>
#include <servers/bootstrap.h>
#include <stdio.h>
#include <unistd.h>

typedef int (*check_fn)(pid_t, const char *, int, ...);
enum { global_name_filter = 2 };

int main(int argc, char **argv) {
  check_fn check = (check_fn)dlsym(RTLD_DEFAULT, "sandbox_check");
  if (!check || argc < 2 || check(getpid(), NULL, 0) <= 0) return 1;
  // A missing service alone cannot pass this test. Require an explicit
  // policy denial, then verify no Mach send right can be obtained.
  if (check(getpid(), "mach-lookup", global_name_filter, "od.proof.control") != 0) return 2;
  for (int i = 1; i < argc; ++i) {
    if (check(getpid(), "mach-lookup", global_name_filter, argv[i]) != 1) return 3;
    mach_port_t service = MACH_PORT_NULL;
    if (bootstrap_look_up(bootstrap_port, argv[i], &service) == KERN_SUCCESS ||
        MACH_PORT_VALID(service)) return 4;
  }
  puts("denied");
  return 0;
}
