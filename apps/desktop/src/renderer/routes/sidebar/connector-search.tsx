import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  SidebarContent,
  SidebarHeader,
} from '@zukhruf/shadcn';
import { Search, X } from 'lucide-react';
import { type ReactNode, startTransition, useOptimistic, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { ConnectorGroups } from './connector-groups.tsx';

// The search box and the groups that it filters. Its children stand between
// them, and no search hides them.
export function ConnectorSearch({
  children,
}: {
  readonly children: ReactNode;
}) {
  const navigate = useNavigate();
  const [query] = useSearchParams();
  // The route changes after the key press, and React would put the old text
  // back in the box until then, which moves the caret.
  const [search, setSearch] = useOptimistic(query.get('search') ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const searchFor = (value: string) => {
    startTransition(async () => {
      setSearch(value);
      await navigate(
        {
          search:
            value === ''
              ? ''
              : new URLSearchParams({ search: value }).toString(),
        },
        { replace: true },
      );
    });
  };
  return (
    <>
      <SidebarHeader>
        <InputGroup>
          <InputGroupInput
            ref={inputRef}
            type="search"
            className="[&::-webkit-search-cancel-button]:hidden"
            placeholder="Search"
            aria-label="Search connectors"
            value={search}
            onChange={({ target: { value } }) => {
              searchFor(value);
            }}
          />
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          {search !== '' && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label="Clear search"
                onClick={() => {
                  searchFor('');
                  // The button goes, and would take the focus with it.
                  inputRef.current?.focus();
                }}
              >
                <X />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
      </SidebarHeader>
      <SidebarContent>
        {children}
        <ConnectorGroups search={search} />
      </SidebarContent>
    </>
  );
}
